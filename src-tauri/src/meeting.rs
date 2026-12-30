//! Only the initiating local workspace view receives speech. No command takes a
//! path, microphone id or arbitrary option. The native desktop owns the final consent sheet.
use serde::Serialize;
use serde_json::{json, Value};
#[cfg(meeting_speech)]
use std::ffi::{c_char, CStr, CString};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use url::Url;

const EVENT: &str = "meeting://speech";
const PREFIX: &str = "/_latent/meeting/";

#[derive(Serialize)]
struct Command {
    id: String,
    command: String,
    language: String,
    zh: bool,
    auto: bool,
}
fn parse(url: &Url) -> Option<Command> {
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    let query = url.path().strip_prefix(PREFIX)?;
    let mut parts = query.split('/');
    let action = parts.next()?;
    let id = parts.next()?;
    let language = parts.next()?;
    let ui = parts.next()?;
    let mode = parts.next()?;
    if parts.next().is_some()
        || !matches!(
            action,
            "start" | "upload" | "dictate" | "pause" | "resume" | "stop"
        )
        || !matches!(
            language,
            "auto"
                | "en-US"
                | "en-GB"
                | "zh-CN"
                | "zh-TW"
                | "zh-HK"
                | "ja-JP"
                | "ko-KR"
                | "fr-FR"
                | "de-DE"
                | "it-IT"
                | "es-ES"
                | "pt-BR"
        )
        || !matches!(ui, "en" | "zh")
        || !matches!(mode, "auto" | "manual")
        || (action == "dictate" && mode != "manual")
        || id.len() != 36
        || !id.bytes().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
    {
        return None;
    }
    Some(Command {
        id: id.to_owned(),
        command: action.to_owned(),
        language: language.to_owned(),
        zh: ui == "zh",
        auto: mode == "auto",
    })
}

type Notify = Arc<dyn Fn(Value) -> bool + Send + Sync>;
struct Binding {
    id: String,
    window: String,
    notify: Notify,
}
static ACTIVE: Mutex<Option<Binding>> = Mutex::new(None);

fn deliver(value: Value) -> bool {
    let Some(id) = value["id"].as_str() else {
        return false;
    };
    let callback = {
        let Ok(mut state) = ACTIVE.lock() else {
            return false;
        };
        let Some(entry) = state.as_ref().filter(|entry| entry.id == id) else {
            return false;
        };
        let handler = Arc::clone(&entry.notify);
        if matches!(
            value["kind"].as_str(),
            Some("complete" | "error" | "cancelled")
        ) {
            *state = None;
        }
        handler
    };
    callback(value)
}

#[cfg(meeting_speech)]
extern "C" fn native_event(raw: *const c_char) -> bool {
    if raw.is_null() {
        return false;
    }
    // SAFETY: the Swift caller passes its own JSON string inside withCString.
    // No borrow or pointer survives this callback.
    std::panic::catch_unwind(|| {
        let bytes = unsafe { CStr::from_ptr(raw) }.to_bytes();
        serde_json::from_slice::<Value>(bytes).is_ok_and(deliver)
    })
    .unwrap_or(false)
}

#[cfg(meeting_speech)]
fn dispatch(request: &Command) {
    extern "C" {
        fn latent_meeting_request(raw: *const c_char, notify: extern "C" fn(*const c_char) -> bool);
    }
    let wire = serde_json::to_vec(request)
        .ok()
        .and_then(|data| CString::new(data).ok());
    if let Some(wire) = wire {
        // SAFETY: Swift copies the UTF-8 buffer synchronously. The callback
        // is a static noncapturing function with the same C calling convention.
        unsafe { latent_meeting_request(wire.as_ptr(), native_event) };
    }
}

#[cfg(windows)]
fn dispatch(request: &Command) {
    use std::io::{BufRead, BufReader, Write};
    use std::os::windows::process::CommandExt;
    use std::process::{ChildStdin, Command as Process, Stdio};
    static INPUT: Mutex<Option<(String, ChildStdin)>> = Mutex::new(None);
    if matches!(request.command.as_str(), "stop" | "pause" | "resume") {
        if let Ok(mut writer) = INPUT.lock() {
            if let Some((id, stdin)) = writer.as_mut() {
                if *id == request.id {
                    let _ = writeln!(stdin, "{}", request.command);
                }
            }
        }
        return;
    }

    let id = request.id.clone();
    let start = || -> Option<_> {
        let exe = std::env::current_exe()
            .ok()?
            .parent()?
            .join("native")
            .join("Jarvis.Native.exe");
        let mut slot = INPUT.lock().ok()?;
        let mut worker = Process::new(&exe)
            .current_dir(exe.parent()?)
            .creation_flags(0x08000000)
            .args([
                "speech",
                &request.command,
                &request.language,
                if request.zh { "zh" } else { "en" },
                if request.auto { "auto" } else { "manual" },
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let stdout = worker.stdout.take()?;
        *slot = Some((id.clone(), worker.stdin.take()?));
        Some((worker, stdout))
    };
    let Some((mut worker, stdout)) = start() else {
        deliver(json!({"id":id,"kind":"error","text":"unavailable"}));
        return;
    };
    std::thread::spawn(move || {
        let mut ended = false;
        for input in BufReader::new(stdout).lines().map_while(Result::ok) {
            if input.len() > 64 * 1024 {
                break;
            }
            let Ok(mut event) = serde_json::from_str::<Value>(&input) else {
                break;
            };
            let Some(kind) = event["kind"].as_str() else {
                break;
            };
            if !matches!(
                kind,
                "confirm"
                    | "preparing"
                    | "recording"
                    | "paused"
                    | "partial"
                    | "final"
                    | "time"
                    | "finishing"
                    | "complete"
                    | "error"
                    | "cancelled"
            ) {
                break;
            }
            ended = matches!(kind, "complete" | "error" | "cancelled");
            event["id"] = json!(id);
            if !deliver(event) || ended {
                break;
            }
        }
        if let Ok(mut slot) = INPUT.lock() {
            if slot.as_ref().is_some_and(|(tag, _)| tag == &id) {
                *slot = None;
            }
        }
        let _ = worker.kill();
        let _ = worker.wait();
        if !ended {
            deliver(json!({"id":id,"kind":"error","text":"interrupted"}));
        }
    });
}

#[cfg(not(any(meeting_speech, windows)))]
fn dispatch(request: &Command) {
    deliver(json!({"id":request.id, "kind":"error","text":"unsupported"}));
}

/// Once the recording window is gone there is no UI to release the mic.
/// Never stop a different window's session. The terminal event clears ACTIVE.
pub(crate) fn release_window(label: &str) {
    let id = ACTIVE.lock().ok().and_then(|active| {
        active
            .as_ref()
            .filter(|entry| entry.window == label)
            .map(|entry| entry.id.clone())
    });
    if let Some(id) = id {
        dispatch(&Command {
            id,
            command: "stop".into(),
            language: "en-US".into(),
            zh: false,
            auto: false,
        });
    }
}

fn workspace_url<R: Runtime>(app: &AppHandle<R>, label: &str) -> Option<Url> {
    let mut url = app.get_webview_window(label)?.url().ok()?;
    let server = crate::navigation::active_origin(app);
    let dev = cfg!(dev) && app.config().identifier == "app.latent.desktop.dev";
    crate::agent_files::workspace_at(&url, server.as_ref(), dev)?;
    url.set_fragment(None);
    Some(url)
}

pub fn request<R: Runtime>(app: &AppHandle<R>, label: &str, url: &Url) {
    let label = label.to_owned();
    let Some(request) = parse(url) else { return };
    let handle = app.clone();
    let origin = url.origin();
    // Reading the webview URL inside a navigation callback can reenter WK.
    // Dispatch off the delegate, and return to AppKit for consent in Swift.
    tauri::async_runtime::spawn_blocking(move || {
        if !matches!(request.command.as_str(), "start" | "upload" | "dictate") {
            if ACTIVE.lock().is_ok_and(|entry| {
                entry
                    .as_ref()
                    .is_some_and(|e| e.id == request.id && e.window == label)
            }) {
                dispatch(&request);
            }
            return;
        }
        let Some(route) = workspace_url(&handle, &label).filter(|url| url.origin() == origin)
        else {
            return;
        };
        let target = handle.clone();
        let sender = label.clone();
        let notify: Notify = Arc::new(move |event| {
            if workspace_url(&target, &sender).as_ref() != Some(&route) {
                return false;
            }
            target
                .get_webview_window(&sender)
                .is_some_and(|window| window.emit_to(sender.as_str(), EVENT, event).is_ok())
        });
        let Ok(mut active) = ACTIVE.lock() else {
            return;
        };
        if active.is_some() {
            drop(active);
            notify(json!({"id":request.id,"kind":"error","text":"busy"}));
            return;
        }
        *active = Some(Binding {
            id: request.id.clone(),
            window: label,
            notify,
        });
        drop(active);
        dispatch(&request);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    fn example() -> String {
        "http://127.0.0.1:3200/_latent/meeting/start/fab2b67b-96c3-496a-b482-1dbd7a388e7f/zh-CN/zh/auto".to_owned()
    }
    #[test]
    fn dictation_is_a_manual_microphone_session() {
        let url = example().replace("/start/", "/dictate/");
        assert!(parse(&Url::parse(&url).unwrap()).is_none());
        let manual = url.replace("/auto", "/manual");
        let request = parse(&Url::parse(&manual).unwrap()).unwrap();
        assert_eq!(request.command, "dictate");
        assert!(!request.auto);
        assert!(parse(&Url::parse(&(manual + "?system=1")).unwrap()).is_none());
    }
    #[test]
    fn no_filenames_or_arbitrary_options() {
        let url = example();
        assert!(parse(&Url::parse(&url).unwrap()).is_some_and(|c| c.auto && c.zh));
        for (prev, next) in [
            ("start", "file"),
            ("fab2b67b", "malformed"),
            ("zh-CN", "xx"),
            ("zh-CN", "a%2Fb"),
            ("auto", "auto?path=ignored"),
            ("auto", "auto#x"),
            ("auto", "auto/extra"),
            ("127.0.0.1", "localhost"),
            ("127.0.0.1", "user@127.0.0.1"),
            ("http:", "file:"),
        ] {
            if let Ok(candidate) = Url::parse(&url.replace(prev, next)) {
                assert!(parse(&candidate).is_none(), "{candidate}");
            }
        }
    }
    #[test]
    fn only_the_bound_session_can_receive_results() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let count = Arc::new(AtomicUsize::new(0));
        let received = count.clone();
        *ACTIVE.lock().unwrap() = Some(Binding {
            id: "a".into(),
            window: "main".into(),
            notify: Arc::new(move |_| {
                received.fetch_add(1, Ordering::SeqCst);
                true
            }),
        });
        assert!(!deliver(json!({"id":"b","kind":"complete"})));
        assert!(deliver(json!({"id":"a","kind":"final"})));
        assert!(deliver(json!({"id":"a","kind":"complete"})));
        assert!(!deliver(json!({"id":"a","kind":"final"})));
        assert_eq!(count.load(Ordering::SeqCst), 2);
    }
}
