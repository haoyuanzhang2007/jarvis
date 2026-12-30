//! Keep the desktop webview on the two origins that are allowed to hold IPC
//! rights: the shell's own page and the exact local server this run started.
//!
//! Tauri's capability system can bind a remote capability to a *pattern*
//! (`http://127.0.0.1:*`), not to the port the supervisor just chose. Without a
//! navigation guard, any page that can get the webview to navigate to another
//! loopback port inherits `desktop-remote` — the same narrow but real IPC surface
//! the app has (read diagnostics, set theme, start a backup, restart the server).
//! A redirect from user content, a link with `target="_top"`, or a future
//! mistake in the app would be enough.
//!
//! The guard allows:
//!  * the shell's own origin (`http://tauri.localhost` on Windows,
//!    `tauri://localhost` elsewhere), where `dist/index.html` lives;
//!  * exactly the active server origin, including its port;
//!  * `about:blank`, the initial empty document;
//!  * the Next.js server in development builds.
//!
//! External destinations never become webview documents. The OS handles
//! web links, plus email and phone links from workspace windows.

use std::sync::Mutex;

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime};
use tauri_plugin_opener::OpenerExt;
use url::Url;

/// WebKit may discard the renderer of a background window. Reload only on
/// that signal. A hung server, a slow editor and a hidden window can all
/// recover in place without discarding live edits.
#[cfg(any(target_os = "macos", test))]
#[derive(Default)]
struct RecoveryBudget {
    attempts: Vec<(String, std::time::Instant)>,
}

#[cfg(any(target_os = "macos", test))]
impl RecoveryBudget {
    fn allow(&mut self, label: &str, now: std::time::Instant) -> bool {
        if label != "main" && !label.starts_with("latent-page-") {
            return false;
        }
        self.attempts.retain(|(_, at)| {
            now.saturating_duration_since(*at) < std::time::Duration::from_secs(60)
        });
        if self.attempts.iter().filter(|(id, _)| id == label).count() >= 3 {
            return false;
        }
        self.attempts.push((label.to_owned(), now));
        true
    }
}

/// The origin of the currently running local server, if it is ready.
#[derive(Default)]
pub struct NavigationState {
    server_origin: Mutex<Option<Url>>,
    #[cfg(target_os = "macos")]
    recovery: Mutex<RecoveryBudget>,
}

#[cfg(target_os = "macos")]
pub(crate) fn recover_renderer(webview: &tauri::Webview) {
    let app = webview.app_handle();
    let label = webview.label();
    crate::meeting::release_window(label);
    let allowed = app
        .state::<NavigationState>()
        .recovery
        .lock()
        .is_ok_and(|mut budget| budget.allow(label, std::time::Instant::now()));
    if !allowed {
        crate::logging::line(app, "lifecycle", "WebKit terminated, reload suppressed");
        return;
    }
    // WKWebView retains its own URL and back list. The normal navigation
    // policy applies on reload, including the exact loopback origin check.
    let status = if webview.reload().is_ok() {
        "WebKit terminated, reloading workspace"
    } else {
        "WebKit terminated, reload failed"
    };
    crate::logging::line(app, "lifecycle", status);
}

/// Set (or clear) the exact origin the webview may navigate to.
pub fn set_server_origin<R: Runtime>(app: &tauri::AppHandle<R>, origin: Option<&str>) {
    let parsed = origin.and_then(|origin| Url::parse(origin).ok());
    if let Ok(mut current) = app.state::<NavigationState>().server_origin.lock() {
        *current = parsed;
    }
}

/// Is this URL allowed to become the webview's top-level document?
///
/// `debug_build` is a parameter rather than a global so the rule can be tested
/// on a release build.
pub fn is_allowed_navigation(url: &Url, server_origin: Option<&Url>, debug_build: bool) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    if is_shell_origin(url) {
        return true;
    }
    if let Some(server) = server_origin {
        if url.origin() == server.origin() {
            return true;
        }
    }
    if debug_build {
        for origin in ["http://127.0.0.1:3200", "http://localhost:3200"] {
            let Ok(dev) = Url::parse(origin) else {
                continue;
            };
            if url.origin() == dev.origin() {
                return true;
            }
        }
    }
    false
}

fn is_shell_origin(url: &Url) -> bool {
    match url.scheme() {
        // Tauri's custom protocol on Linux and macOS.
        "tauri" => url.host_str() == Some("localhost"),
        // Tauri's localhost mapping on Windows and Android.
        "http" | "https" => url.host_str() == Some("tauri.localhost"),
        _ => false,
    }
}

// Used only after denying navigation. Never pass arbitrary protocols or
// embedded credentials to the OS, even when a link came from a stale page.
fn external_link(url: &Url, workspace_window: bool) -> bool {
    if !url.username().is_empty() || url.password().is_some() || is_shell_origin(url) {
        return false;
    }
    match url.scheme() {
        "http" | "https" => url.has_host(),
        "mailto" if workspace_window && url.cannot_be_a_base() => {
            let text = url.as_str().to_ascii_lowercase();
            url.path().contains('@')
                && !text.contains("%0a")
                && !text.contains("%0d")
                && !text.contains("%00")
        }
        "tel" if workspace_window && url.cannot_be_a_base() => {
            url.query().is_none()
                && url.fragment().is_none()
                && url.path().bytes().any(|b| b.is_ascii_digit())
                && url
                    .path()
                    .bytes()
                    .all(|b| b.is_ascii_digit() || b"+.()- ".contains(&b))
        }
        _ => false,
    }
}

pub(crate) fn active_origin<R: Runtime>(app: &tauri::AppHandle<R>) -> Option<Url> {
    app.state::<NavigationState>()
        .server_origin
        .lock()
        .ok()
        .and_then(|current| current.clone())
}

/// The navigation-guard plugin.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("navigation-guard")
        .on_navigation(|webview, url| {
            let server = active_origin(webview.app_handle());
            let workspace_window =
                webview.label() == "main" || webview.label().starts_with("latent-page-");
            if is_allowed_navigation(url, server.as_ref(), cfg!(dev)) {
                // A private routing signal only. It can never load a document.
                #[cfg(any(target_os = "macos", windows))]
                if url.path().starts_with("/_latent/meeting/") {
                    if workspace_window {
                        crate::meeting::request(webview.app_handle(), webview.label(), url);
                    }
                    return false;
                }
                // Both file actions stay on the current document and require
                // an active workspace on the trusted local origin. Native
                // code owns all paths. A download carries one opaque ticket.
                #[cfg(any(target_os = "macos", windows))]
                if url.path() == "/_latent/choose-agent-files"
                    || url.path().starts_with("/_latent/download-agent-file/")
                {
                    if workspace_window
                        && url.scheme() == "http"
                        && url.host_str() == Some("127.0.0.1")
                        && url.query().is_none()
                        && url.fragment().is_none()
                    {
                        if let Some(token) =
                            url.path().strip_prefix("/_latent/download-agent-file/")
                        {
                            crate::agent_files::download(
                                webview.app_handle(),
                                webview.label(),
                                token,
                            );
                        } else {
                            crate::agent_files::request(webview.app_handle(), webview.label());
                        }
                    }
                    return false;
                }
                return true;
            }

            // Keep the note in place irrespective of the system handler.
            if external_link(url, workspace_window) {
                let _ = webview
                    .app_handle()
                    .opener()
                    .open_url(url.as_str(), None::<&str>);
            }
            false
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recover_dead_renderers_only_for_workspace_windows_without_reload_loops() {
        let mut budget = RecoveryBudget::default();
        let now = std::time::Instant::now();
        assert!(!budget.allow("utility", now));
        for _ in 0..3 {
            assert!(budget.allow("main", now));
        }
        assert!(budget.allow("latent-page-41", now));
        assert!(!budget.allow("main", now + std::time::Duration::from_secs(59)));
        assert!(budget.allow("main", now + std::time::Duration::from_secs(60)));
        assert_eq!(budget.attempts.len(), 1);
    }

    fn server() -> Url {
        Url::parse("http://127.0.0.1:47821").expect("server URL")
    }

    #[test]
    fn the_shell_page_is_allowed_on_every_desktop_platform() {
        for origin in [
            "http://tauri.localhost/",
            "https://tauri.localhost/",
            "tauri://localhost/index.html",
        ] {
            let url = Url::parse(origin).expect("shell URL");
            assert!(
                is_allowed_navigation(&url, Some(&server()), false),
                "{origin} should be allowed"
            );
        }
    }

    #[test]
    fn only_the_exact_active_server_origin_is_allowed() {
        assert!(is_allowed_navigation(
            &Url::parse("http://127.0.0.1:47821/login?next=/").expect("URL"),
            Some(&server()),
            false
        ));
        for other in [
            "http://127.0.0.1:47822/",
            "http://localhost:47821/",
            "http://127.0.0.1/",
            "https://127.0.0.1:47821/",
            "http://127.0.0.1.evil.example:47821/",
        ] {
            let url = Url::parse(other).expect("URL");
            assert!(
                !is_allowed_navigation(&url, Some(&server()), false),
                "{other} must not inherit the app's IPC rights"
            );
        }
    }

    #[test]
    fn external_handlers_leave_the_document_and_ipc_origin_unchanged() {
        for value in [
            "https://x.com/author/status/123",
            "http://example.org/article?section=2#title",
            "mailto:hello@example.org?subject=Question",
            "tel:+1-555-0100",
        ] {
            let url = Url::parse(value).unwrap();
            assert!(!is_allowed_navigation(&url, Some(&server()), false));
            assert!(external_link(&url, true), "{value}");
            assert_eq!(external_link(&url, false), value.starts_with("http"));
        }
        for value in [
            "file:///tmp/note",
            "javascript:alert(1)",
            "data:text/plain,hello",
            "https://user:password@example.org/",
            "http://tauri.localhost/",
            "mailto://example.org/test@invalid.test",
            "mailto:x@example.org?subject=%0D%0Aextra",
            "tel://host/123",
            "tel:*12#",
            "tel:123?dial=1",
        ] {
            assert!(!external_link(&Url::parse(value).unwrap(), true), "{value}");
        }
    }

    #[test]
    fn external_and_dangerous_schemes_are_denied() {
        for other in [
            "https://example.com/",
            "http://192.168.1.10:47821/",
            "javascript:alert(1)",
            "data:text/html,hello",
            "file:///C:/Windows/System32/calc.exe",
        ] {
            let url = Url::parse(other).expect("URL");
            assert!(
                !is_allowed_navigation(&url, Some(&server()), false),
                "{other} must be blocked"
            );
        }
    }

    #[test]
    fn about_blank_is_allowed_before_the_page_loads() {
        assert!(is_allowed_navigation(
            &Url::parse("about:blank").expect("URL"),
            None,
            false
        ));
    }

    #[test]
    fn the_dev_server_is_only_allowed_in_a_debug_build() {
        for origin in ["http://127.0.0.1:3200/", "http://localhost:3200/"] {
            let dev = Url::parse(origin).expect("URL");
            assert!(is_allowed_navigation(&dev, None, true));
            assert!(!is_allowed_navigation(&dev, None, false));
        }
        let other = Url::parse("http://127.0.0.1:3201/").expect("URL");
        assert!(!is_allowed_navigation(&other, None, true));
    }

    #[test]
    fn an_origin_with_userinfo_cannot_spoof_the_host() {
        let url = Url::parse("http://127.0.0.1:47821@evil.example/").expect("URL");
        assert!(!is_allowed_navigation(&url, Some(&server()), false));
    }
}
