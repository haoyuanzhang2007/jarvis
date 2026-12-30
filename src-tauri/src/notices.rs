//! A local workspace can signal only a fixed, generic event. Neither arbitrary
//! text nor navigation targets cross this boundary. User-facing permission
//! requests and tests are restricted to focused notification preferences.
use std::sync::Mutex;
use std::time::Instant;
use tauri::{AppHandle, WebviewWindow};

fn category(action: &str, settings: bool) -> Option<i32> {
    match action {
        "status" => Some(0),
        "enable" if settings => Some(1),
        "test" if settings => Some(2),
        "reply" => Some(3),
        "reminder" => Some(4),
        "calendar" => Some(5),
        "agent" => Some(6),
        _ => None,
    }
}

static LAST: Mutex<[Option<Instant>; 7]> = Mutex::new([None; 7]);
fn admit(operation: i32) -> bool {
    if operation == 0 {
        return true;
    }
    let Ok(mut lock) = LAST.lock() else {
        return false;
    };
    let Some(last) = lock.get_mut(operation as usize) else {
        return false;
    };
    if last.is_some_and(|time| time.elapsed().as_secs() < if operation <= 2 { 2 } else { 8 }) {
        return false;
    }
    *last = Some(Instant::now());
    true
}

pub(crate) async fn handle(
    app: AppHandle,
    window: WebviewWindow,
    action: &str,
    count: Option<u32>,
    zh: bool,
    audible: bool,
) -> Result<&'static str, String> {
    let denied = "Notifications are unavailable for this window.";
    let url = window.url().map_err(|_| denied)?;
    let origin = crate::navigation::active_origin(&app);
    let workspace = crate::agent_files::workspace_at(&url, origin.as_ref(), crate::hot_dev(&app))
        .ok_or(denied)?;
    if window.label() != "main" && !window.label().starts_with("latent-page-") {
        return Err(denied.into());
    }
    if action == "badge" {
        let number = count.filter(|c| *c <= 9999).ok_or(denied)?;
        #[cfg(windows)]
        window
            .set_overlay_icon((number > 0).then(|| taskbar_badge(number)))
            .map_err(|_| denied)?;
        #[cfg(not(windows))]
        window
            .set_badge_count((number > 0).then_some(i64::from(number)))
            .map_err(|_| denied)?;
        return Ok("badge");
    }
    let settings = url.path() == format!("/w/{workspace}/settings/notifications")
        && window.is_focused().unwrap_or(false);
    let operation = category(action, settings).ok_or(denied)?;
    if !admit(operation) {
        return Ok("recent");
    }
    Ok(dispatch(operation, zh, audible).await)
}

#[cfg(not(any(meeting_speech, windows)))]
async fn dispatch(_: i32, _: bool, _: bool) -> &'static str {
    "preview"
}

#[cfg(meeting_speech)]
async fn dispatch(operation: i32, zh: bool, audible: bool) -> &'static str {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::LazyLock;
    use std::time::Duration;
    use tokio::sync::oneshot;

    static TOKEN: AtomicU64 = AtomicU64::new(1);
    static WAITING: LazyLock<Mutex<HashMap<u64, oneshot::Sender<i32>>>> =
        LazyLock::new(|| Mutex::new(HashMap::new()));
    extern "C" fn complete(id: u64, status: i32) {
        if let Ok(mut waiting) = WAITING.lock() {
            if let Some(reply) = waiting.remove(&id) {
                let _ = reply.send(status);
            }
        }
    }
    extern "C" {
        fn latent_desktop_notice(
            id: u64,
            operation: i32,
            zh: bool,
            audible: bool,
            complete: extern "C" fn(u64, i32),
        );
    }
    let id = TOKEN.fetch_add(1, Ordering::Relaxed);
    let (send, receive) = oneshot::channel();
    {
        let Ok(mut waiting) = WAITING.lock() else {
            return "error";
        };
        if waiting.len() >= 16 {
            return "recent";
        }
        waiting.insert(id, send);
    }
    // SAFETY: scalars and a static callback only. Late completions after a
    // timeout see an expired token and cannot outlive a referenced object.
    unsafe { latent_desktop_notice(id, operation, zh, audible, complete) };
    let status = tokio::time::timeout(
        Duration::from_secs(if operation == 1 { 90 } else { 8 }),
        receive,
    )
    .await;
    if let Ok(mut waiting) = WAITING.lock() {
        waiting.remove(&id);
    }
    match status {
        Ok(Ok(1)) => "sent",
        Ok(Ok(2)) => "authorized",
        Ok(Ok(3)) => "denied",
        Ok(Ok(4)) => "prompt",
        Ok(Ok(5)) => "preview",
        _ => "error",
    }
}

#[cfg(windows)]
fn taskbar_badge(number: u32) -> tauri::image::Image<'static> {
    let mut pixels = vec![0u8; 32 * 32 * 4];
    for y in 0..32usize {
        for x in 0..32usize {
            if (x as f32 - 15.5).powi(2) + (y as f32 - 15.5).powi(2) < 245.0 {
                let i = (y * 32 + x) * 4;
                pixels[i..i + 4].copy_from_slice(&[212, 50, 56, 255]);
            }
        }
    }
    let glyphs = [
        [7, 5, 5, 5, 7],
        [2, 6, 2, 2, 7],
        [7, 1, 7, 4, 7],
        [7, 1, 7, 1, 7],
        [5, 5, 7, 1, 1],
        [7, 4, 7, 1, 7],
        [7, 4, 7, 5, 7],
        [7, 1, 1, 1, 1],
        [7, 5, 7, 5, 7],
        [7, 5, 7, 1, 7],
        [0, 2, 7, 2, 0],
    ];
    let text = if number > 99 {
        "99+".into()
    } else {
        number.to_string()
    };
    let unit = if text.len() == 3 { 2 } else { 3 };
    let left = (32 - (4 * text.len() - 1) * unit) / 2;
    for (i, ch) in text.chars().enumerate() {
        for (y, row) in glyphs[ch.to_digit(10).unwrap_or(10) as usize]
            .iter()
            .enumerate()
        {
            for x in 0..3 {
                if *row & (4 >> x) == 0 {
                    continue;
                }
                for dy in 0..unit {
                    for dx in 0..unit {
                        let offset = (((32 - unit * 5) / 2 + y * unit + dy) * 32
                            + left
                            + (i * 4 + x) * unit
                            + dx)
                            * 4;
                        pixels[offset..offset + 4].fill(255);
                    }
                }
            }
        }
    }
    tauri::image::Image::new_owned(pixels, 32, 32)
}

#[cfg(windows)]
async fn dispatch(operation: i32, zh: bool, audible: bool) -> &'static str {
    tauri::async_runtime::spawn_blocking(move || {
        use windows::{core::HSTRING, Data::Xml::Dom::XmlDocument,
            UI::Notifications::{NotificationSetting, ToastNotificationManager, ToastNotification}};
        let attempt = || -> windows::core::Result<&'static str> {
            let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from("app.latent.desktop"))?;
            if notifier.Setting()? != NotificationSetting::Enabled {return Ok("denied");}
            let message = match operation {
                0 | 1 => return Ok("authorized"),
                2 => ("通知已就绪。","Notifications are ready."),
                3 => ("你收到了一条新回复。","You have a new reply."),
                4 => ("有一项页面提醒到期了。","You have a page reminder."),
                5 => ("日历中的会议即将开始。","A calendar meeting is starting."),
                6 => ("智能体任务有新进展。","An agent task has an update."),
                _ => return Ok("error"),
            };
            let doc = XmlDocument::new()?;
            let text=if zh {message.0} else {message.1};
            let sound=if audible {""} else {"<audio silent=\"true\"/>"};
            doc.LoadXml(&HSTRING::from(format!("<toast><visual><binding template=\"ToastGeneric\"><text>Jarvis</text><text>{text}</text></binding></visual>{sound}</toast>")))?;
            notifier.Show(&ToastNotification::CreateToastNotification(&doc)?)?;
            Ok("sent")
        };
        attempt().unwrap_or("error")
    }).await.unwrap_or("error")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn permission_and_test_are_settings_only() {
        for action in ["enable", "test"] {
            assert!(category(action, true).is_some());
            assert!(category(action, false).is_none());
        }
    }
    #[test]
    fn accepts_only_the_catalog() {
        for action in [
            "",
            "content",
            "title",
            "file",
            "test?title=custom",
            "https://example.org",
        ] {
            assert!(category(action, true).is_none());
        }
        for action in ["reply", "reminder", "calendar", "agent"] {
            assert!(category(action, false).is_some());
        }
    }
    #[test]
    fn throttles_repeated_banners() {
        assert!(admit(2));
        assert!(!admit(2));
        assert!(admit(0));
        assert!(admit(0));
        assert!(!admit(8));
    }
}
