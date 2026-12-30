//! Anonymous public shares and explicitly pasted private chats use different
//! WebKit stores. Neither accepts an arbitrary host, script, header or query.
use std::{
    collections::{HashMap, VecDeque},
    ffi::{c_char, CString},
    sync::{
        atomic::{AtomicU64, Ordering},
        LazyLock, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{ipc::Response, AppHandle, WebviewWindow};
use tokio::sync::oneshot;

use crate::chat_source::{here, private_url, share_id};

const MAX_BYTES: usize = 12 * 1024 * 1024;
const DENIED: &str = "Chat import is unavailable in this window.";

enum Page {
    Html(Vec<u8>),
    Unavailable,
    Large,
    Unsupported,
    Cancelled,
    Incomplete,
}

#[derive(Default)]
struct Requests {
    active: HashMap<u64, oneshot::Sender<Page>>,
    recent: VecDeque<Instant>,
}

impl Requests {
    fn admit(&mut self, now: Instant, token: u64, send: oneshot::Sender<Page>) -> bool {
        self.recent
            .retain(|t| now.saturating_duration_since(*t) < Duration::from_secs(60));
        if self.active.len() >= 2 || self.recent.len() >= 24 {
            return false;
        }
        self.recent.push_back(now);
        self.active.insert(token, send);
        true
    }
}

static WAITING: LazyLock<Mutex<Requests>> = LazyLock::new(|| Mutex::new(Requests::default()));
static NEXT: AtomicU64 = AtomicU64::new(1);

fn take(token: u64) -> Option<oneshot::Sender<Page>> {
    WAITING.lock().ok()?.active.remove(&token)
}

extern "C" fn complete(token: u64, status: i32, ptr: *const u8, count: usize) {
    let Some(reply) = take(token) else { return };
    let page = match status {
        2 => Page::Large,
        3 => Page::Unsupported,
        4 => Page::Cancelled,
        5 => Page::Incomplete,
        0 if count > MAX_BYTES => Page::Large,
        0 if !ptr.is_null() && count != 0 => {
            // SAFETY: Swift lends a contiguous Data buffer only for this call.
            let bytes = unsafe { std::slice::from_raw_parts(ptr, count) };
            Page::Html(bytes.to_vec())
        }
        _ => Page::Unavailable,
    };
    let _ = reply.send(page);
}

pub(crate) async fn read(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
) -> Result<Response, String> {
    if !share_id(&id) || !window.is_focused().unwrap_or(false) {
        return Err(DENIED.into());
    }
    let route = here(&app, &window).ok_or(DENIED)?;
    let id = CString::new(id).map_err(|_| DENIED)?;
    let (send, receive) = oneshot::channel();
    let token = NEXT.fetch_add(1, Ordering::Relaxed);
    if !WAITING
        .lock()
        .is_ok_and(|mut entries| entries.admit(Instant::now(), token, send))
    {
        return Ok(Response::new(r#"{"issue":"unavailable"}"#.to_owned()));
    }
    extern "C" {
        fn jarvis_chat_share(
            token: u64,
            id: *const c_char,
            reply: extern "C" fn(u64, i32, *const u8, usize),
        );
    }
    // SAFETY: Swift copies the UUID before queuing its main-thread work. Only
    // an opaque request number and a static function survive this stack frame.
    unsafe { jarvis_chat_share(token, id.as_ptr(), complete) };
    let page = tokio::time::timeout(Duration::from_secs(17), receive).await;
    take(token);
    if here(&app, &window).as_ref() != Some(&route) {
        return Err(DENIED.into());
    }
    match page {
        // WebKit's postMessage transport serializes raw buffers as a JS
        // array of numbers. Serialize the validated document once as a
        // JSON string instead. HTML never runs in either webview.
        Ok(Ok(Page::Html(bytes))) => match String::from_utf8(bytes) {
            Ok(html) => serde_json::to_string(&html)
                .map(Response::new)
                .map_err(|_| DENIED.to_owned()),
            Err(_) => Ok(Response::new(r#"{"issue":"unavailable"}"#.to_owned())),
        },
        Ok(Ok(Page::Large)) => Ok(Response::new(r#"{"issue":"large"}"#.to_owned())),
        Ok(Ok(Page::Unsupported)) => Ok(Response::new("null".to_owned())),
        _ => Ok(Response::new(r#"{"issue":"unavailable"}"#.to_owned())),
    }
}

pub(crate) async fn conversation(
    app: AppHandle,
    window: WebviewWindow,
    url: String,
    request: String,
    cancel: bool,
) -> Result<Response, String> {
    if !private_url(&url) || !share_id(&request) {
        return Err(DENIED.into());
    }
    let key = CString::new(format!("{}:{request}", window.label())).map_err(|_| DENIED)?;
    let address = CString::new(url).map_err(|_| DENIED)?;
    let script = CString::new(concat!(
        include_str!("../../src/lib/chat-import/capture.js"),
        "\nreturn globalThis.captureChat(expected);"
    ))
    .map_err(|_| DENIED)?;
    extern "C" {
        fn jarvis_private_chat(
            token: u64,
            request: *const c_char,
            url: *const c_char,
            program: *const c_char,
            dev: bool,
            reply: extern "C" fn(u64, i32, *const u8, usize),
        );
    }
    // SAFETY: The Swift side copies these strings synchronously. The program
    // is compiled into Jarvis, never supplied by a caller or a website.
    let start = |token| unsafe {
        jarvis_private_chat(
            token,
            key.as_ptr(),
            address.as_ptr(),
            script.as_ptr(),
            crate::hot_dev(&app),
            complete,
        )
    };
    if cancel {
        start(0);
        return Ok(Response::new("null".to_owned()));
    }
    let route = here(&app, &window).ok_or(DENIED)?;
    if !window.is_focused().unwrap_or(false) {
        return Err(DENIED.into());
    }
    let (send, receive) = oneshot::channel();
    let token = NEXT.fetch_add(1, Ordering::Relaxed);
    if !WAITING
        .lock()
        .is_ok_and(|mut entries| entries.admit(Instant::now(), token, send))
    {
        return Ok(Response::new(r#"{"issue":"unavailable"}"#.to_owned()));
    }
    start(token);
    let page = tokio::time::timeout(Duration::from_secs(600), receive).await;
    if take(token).is_some() {
        start(0);
    }
    if here(&app, &window).as_ref() != Some(&route) {
        return Err(DENIED.into());
    }
    let response = match page {
        Ok(Ok(Page::Html(bytes))) => {
            let data = String::from_utf8(bytes).map_err(|_| DENIED)?;
            serde_json::to_string(&data).map_err(|_| DENIED)?
        }
        Ok(Ok(Page::Cancelled)) => r#"{"issue":"cancelled"}"#.to_owned(),
        Ok(Ok(Page::Large)) => r#"{"issue":"large"}"#.to_owned(),
        Ok(Ok(Page::Incomplete)) => r#"{"issue":"incomplete"}"#.to_owned(),
        Ok(Ok(Page::Unsupported)) => "null".to_owned(),
        _ => r#"{"issue":"unavailable"}"#.to_owned(),
    };
    Ok(Response::new(response))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_chat_accepts_only_a_single_conversation() {
        let id = "01234567-89ab-4def-8abc-0123456789ef";
        let url = format!("https://chatgpt.com/c/{id}");
        assert!(private_url(&url));
        assert!(private_url(&format!(
            "https://chatgpt.com/g/g-p-12_example/c/{id}"
        )));
        for bad in [
            format!("{url}?x"),
            format!("{url}#x"),
            format!("{url}/"),
            url.replace("com", "com.evil"),
            url.replace("com", "com@evil.org"),
            url.replace("/c/", "/share/"),
            url.replace("/c/", "/g/../c/"),
            url.replace("/c/", "/g/g-%2f/c/"),
        ] {
            assert!(!private_url(&bad));
        }
    }

    #[test]
    fn only_the_workspace_can_import_shares_in_dev_and_release() {
        use serde_json::Value;
        let dev: Value = serde_json::from_str(include_str!("../tauri.dev.conf.json")).unwrap();
        let desktop: Value =
            serde_json::from_str(include_str!("../capabilities/desktop-remote.json")).unwrap();
        let command: Value =
            serde_json::from_str(include_str!("../capabilities/desktop-command.json")).unwrap();
        let configs = dev["app"]["security"]["capabilities"].as_array().unwrap();
        for config in configs.iter().chain([&desktop, &command]) {
            let can_read = config["permissions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|name| name == "allow-read-chat-share");
            assert_eq!(
                can_read,
                config["permissions"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|n| n == "allow-read-chat-conversation")
            );
            assert_eq!(
                can_read,
                config["identifier"] == "hot-workspace" || config["identifier"] == "desktop-remote"
            );
            if can_read {
                assert_eq!(
                    config["windows"],
                    serde_json::json!(["main", "latent-page-*"])
                );
            }
        }
    }

    #[test]
    fn share_only_accepts_a_canonical_id() {
        let id = "01234567-89ab-4def-8abc-0123456789ef";
        assert!(share_id(id));
        for other in [
            "",
            &id.to_ascii_uppercase(),
            &id.replace('-', "_"),
            &format!("{id}?url=a"),
            &format!("/share/{id}"),
            &format!("https://chatgpt.com/share/{id}"),
            &format!("{id}#x"),
            &format!("{id}/"),
            &format!("../{id}"),
            &id.replace('a', "%"),
        ] {
            assert!(!share_id(other));
        }
    }

    #[test]
    fn limits_parallel_requests_and_resets_after_a_minute() {
        let now = Instant::now();
        let mut requests = Requests::default();
        assert!(requests.admit(now, 1, oneshot::channel().0));
        assert!(requests.admit(now, 2, oneshot::channel().0));
        assert!(!requests.admit(now, 3, oneshot::channel().0));
        requests.active.clear();
        for n in 3..=24 {
            assert!(requests.admit(now, n, oneshot::channel().0));
            requests.active.remove(&n);
        }
        assert!(!requests.admit(now + Duration::from_secs(59), 25, oneshot::channel().0));
        assert!(requests.admit(now + Duration::from_secs(60), 25, oneshot::channel().0));
    }

    #[test]
    fn ignores_late_replies_and_rejects_oversized_buffers_before_reading() {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let (send, mut receive) = oneshot::channel();
        WAITING.lock().unwrap().active.insert(id, send);
        complete(id, 0, std::ptr::null(), MAX_BYTES + 1);
        complete(id, 0, std::ptr::null(), 0);
        assert!(matches!(receive.try_recv(), Ok(Page::Large)));
        assert!(take(id).is_none());
    }
}
