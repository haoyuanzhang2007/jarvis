//! Desktop launcher. The OS owns shortcut registration. Only the active workspace
//! can change it, and the floating view can only return a typed selection to
//! the workspace it came from. No keystroke stream or native window handles
//! are exposed to either document.

use crate::{agent_files::workspace_at, hot_dev, navigation, shell, state};
use global_hotkey::{hotkey::HotKey, GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const PANEL: &str = "latent-command";
const PREFS: &str = "commandSearch";
const DENIED: &str = "Unavailable for this window.";

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preferences {
    enabled: bool,
    shortcut: String,
    ai_enabled: bool,
    assistant: String,
    menu_bar: bool,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            enabled: false,
            shortcut: "Cmd+Shift+K".into(),
            ai_enabled: false,
            assistant: "Cmd+Shift+J".into(),
            menu_bar: cfg!(windows),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Choice {
    Page {
        id: String,
        separate: bool,
        created: bool,
    },
    Ask {
        prompt: String,
    },
    Route {
        path: String,
    },
}

impl Choice {
    fn valid(&self) -> bool {
        match self {
            Self::Page { id, .. } => valid_id(id),
            Self::Ask { prompt } => prompt.len() <= 16_384 && !prompt.contains('\0'),
            Self::Route { path } => {
                if path.len() > 32_768
                    || path.contains(['#', '\\'])
                    || path.chars().any(char::is_control)
                {
                    return false;
                }
                match path.split_once('?') {
                    None => matches!(
                        path.as_str(),
                        "" | "/inbox" | "/settings" | "/templates" | "/trash" | "/search"
                    ),
                    Some(("/search" | "/trash", _)) => true,
                    Some(("/settings", "section=preferences&focus=commandSearch")) => true,
                    _ => false,
                }
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Get,
    Configure { preferences: Preferences },
    Resize { preview: bool },
    Close,
    Choose { choice: Choice },
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

// Canonical modifier order keeps duplicate checks independent of keyboard
// layout. Never take over unmodified typing, a media key or a lone Cmd+letter.
fn shortcut(input: &str) -> Option<HotKey> {
    let (mods, key) = input.rsplit_once('+')?;
    if !matches!(
        mods,
        "Cmd+Shift"
            | "Cmd+Alt"
            | "Cmd+Ctrl"
            | "Cmd+Ctrl+Alt"
            | "Cmd+Ctrl+Shift"
            | "Cmd+Alt+Shift"
            | "Cmd+Ctrl+Alt+Shift"
    ) {
        return None;
    }
    if !(key == "Space" || (key.len() == 1 && key.as_bytes()[0].is_ascii_uppercase())) {
        return None;
    }
    if matches!(
        input,
        "Cmd+Shift+Q" | "Cmd+Ctrl+Q" | "Cmd+Alt+Shift+Q" | "Cmd+Alt+Space" | "Cmd+Ctrl+Space"
    ) {
        return None;
    }
    // "Cmd" means the primary shortcut modifier in the stored preferences.
    // On Windows never register the system Win key or remap Cmd+Ctrl.
    if cfg!(windows) {
        if input.contains("Ctrl") {
            return None;
        }
        return input.replacen("Cmd+", "Ctrl+", 1).parse().ok();
    }
    input.parse().ok()
}

impl Preferences {
    fn keys(&self) -> Result<[Option<HotKey>; 2], &'static str> {
        let find = shortcut(&self.shortcut).ok_or("invalid")?;
        let ai = shortcut(&self.assistant).ok_or("invalid")?;
        if find == ai {
            return Err("duplicate");
        }
        Ok([self.enabled.then_some(find), self.ai_enabled.then_some(ai)])
    }
}

trait Registration {
    fn add(&self, key: HotKey) -> bool;
    fn remove(&self, key: HotKey);
}

impl Registration for GlobalHotKeyManager {
    fn add(&self, key: HotKey) -> bool {
        self.register(key).is_ok()
    }
    fn remove(&self, key: HotKey) {
        if let Err(e) = self.unregister(key) {
            log::warn!("Could not release a desktop shortcut: {e}");
        }
    }
}

fn replace_keys(
    manager: &impl Registration,
    old: &Preferences,
    next: &Preferences,
) -> Result<(), &'static str> {
    let old = old.keys()?;
    let next = next.keys()?;
    // Keep the current shortcuts live until *all* replacements have succeeded.
    let mut added = Vec::new();
    for (i, key) in next.iter().enumerate() {
        if let Some(key) = key.filter(|_| !old.contains(key)) {
            if !manager.add(key) {
                for new in added {
                    manager.remove(new);
                }
                return Err(if i == 0 {
                    "searchBusy"
                } else {
                    "assistantBusy"
                });
            }
            added.push(key);
        }
    }
    for key in old.into_iter().flatten() {
        if !next.contains(&Some(key)) {
            manager.remove(key);
        }
    }
    Ok(())
}

// Both setup and configure run on the Tauri event loop. In particular
// Windows keeps the hotkey message HWND on the thread that created it.
thread_local! {
    static MANAGER: std::cell::RefCell<Option<GlobalHotKeyManager>> = const { std::cell::RefCell::new(None) };
}

#[derive(Default)]
struct Bindings {
    current: Preferences,
    startup_error: Option<&'static str>,
}

// Creating an NSStatusItem and hiding it immediately still makes the menu
// bar shift during launch. Create it only after an explicit opt-in.
fn set_menu_bar_icon(app: &AppHandle, visible: bool) -> tauri::Result<()> {
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_visible(visible)?;
    } else if visible {
        crate::shell::build_tray(app)?;
    }
    Ok(())
}

impl Bindings {
    fn apply(&mut self, app: &AppHandle, next: Preferences) -> Result<(), &'static str> {
        next.keys()?;
        MANAGER.with(|slot| {
            let mut manager = slot.try_borrow_mut().map_err(|_| "unavailable")?;
            if manager.is_none() && (next.enabled || next.ai_enabled) {
                *manager = Some(GlobalHotKeyManager::new().map_err(|_| "unavailable")?);
            }
            if let Some(manager) = manager.as_ref() {
                replace_keys(manager, &self.current, &next)?;
            }
            if next.menu_bar != self.current.menu_bar
                && set_menu_bar_icon(app, next.menu_bar).is_err()
            {
                if let Some(manager) = manager.as_ref() {
                    let _ = replace_keys(manager, &next, &self.current);
                }
                return Err("tray");
            }
            Ok(())
        })?;
        self.current = next;
        self.startup_error = None;
        Ok(())
    }
    fn response(&self, error: Option<&str>) -> serde_json::Value {
        serde_json::json!({ "preferences": self.current, "error": error.or(self.startup_error) })
    }
}

#[derive(Default)]
struct Launcher {
    bindings: Mutex<Bindings>,
    session: Mutex<Session>,
}

#[derive(Default)]
struct Session {
    // The source is fixed until the next invocation, even if another workspace
    // gains focus while data is being fetched.
    source: Option<(String, Url)>,
    generation: u64,
}

pub fn setup(app: &AppHandle) {
    let mut prefs = state::pref(app, PREFS, Preferences::default());
    if prefs.keys().is_err() {
        prefs = Preferences::default();
    }
    let mut bindings = Bindings::default();
    let mut warning = None;
    // An app launched earlier may now hold one of the saved keys. Leave the
    // other one available and surface the actual state when Settings opens.
    loop {
        match bindings.apply(app, prefs.clone()) {
            Ok(()) => break,
            Err(error) => {
                warning.get_or_insert(error);
                match error {
                    "searchBusy" => prefs.enabled = false,
                    "assistantBusy" => prefs.ai_enabled = false,
                    "tray" => prefs.menu_bar = bindings.current.menu_bar,
                    "unavailable" => {
                        prefs.enabled = false;
                        prefs.ai_enabled = false;
                    }
                    _ => break,
                }
            }
        }
    }
    bindings.startup_error = warning;
    app.manage(Launcher {
        bindings: Mutex::new(bindings),
        ..Default::default()
    });
    let handle = app.clone();
    GlobalHotKeyEvent::set_event_handler(Some(move |event: GlobalHotKeyEvent| {
        if event.state() != HotKeyState::Pressed {
            return;
        }
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let index = app
                .state::<Launcher>()
                .bindings
                .lock()
                .ok()
                .and_then(|b| b.current.keys().ok())
                .and_then(|keys| {
                    keys.iter()
                        .position(|k| k.is_some_and(|key| key.id() == event.id()))
                });
            if let Some(index) = index {
                launch(&app, index == 1);
            }
        });
    }));
}

fn panel_url(app: &AppHandle, window: &WebviewWindow) -> Option<Url> {
    if window.label() != "main" && !window.label().starts_with("latent-page-") {
        return None;
    }
    let url = window.url().ok()?;
    let origin = navigation::active_origin(app);
    let slug = workspace_at(&url, origin.as_ref(), hot_dev(app))?;
    if !valid_id(&slug) {
        return None;
    }
    url.join(&format!("/command-search/{slug}")).ok()
}

fn pair(app: &AppHandle) -> Option<(WebviewWindow, Url)> {
    let (label, url) = app
        .state::<Launcher>()
        .session
        .lock()
        .ok()?
        .source
        .clone()?;
    let window = app.get_webview_window(&label)?;
    (panel_url(app, &window)? == url).then_some((window, url))
}

fn dimensions(window: &WebviewWindow, preview: bool) -> (f64, f64) {
    let desired = if preview { 1008.0_f64 } else { 676.0_f64 };
    let Some(monitor) = window.current_monitor().ok().flatten() else {
        return (desired, 700.);
    };
    let area = monitor
        .work_area()
        .size
        .to_logical::<f64>(monitor.scale_factor());
    (
        desired.min((area.width - 32.).max(360.)),
        700.0_f64.min((area.height - 32.).max(320.)),
    )
}

// Window::set_size is asynchronous on macOS. Calling center() immediately
// afterwards can calculate the position from the previous width.
fn position_for_width(window: &WebviewWindow, width: f64) {
    let (Ok(Some(screen)), Ok(position)) = (window.current_monitor(), window.outer_position())
    else {
        return;
    };
    let area = screen.work_area();
    let center = area.position.x
        + ((f64::from(area.size.width) - width * screen.scale_factor()) / 2.).round() as i32;
    let _ = window.set_position(tauri::PhysicalPosition::new(center, position.y));
}

#[cfg(target_os = "macos")]
fn style(panel: &WebviewWindow) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{
        NSWindow, NSWindowButton as Button, NSWindowCollectionBehavior as Behavior,
    };
    let Some(_mtm) = MainThreadMarker::new() else {
        return;
    };
    let Ok(raw) = panel.ns_window() else {
        return;
    };
    // SAFETY: the webview retains the NSWindow. This borrow ends on the main
    // thread before we return or release the webview.
    if let Some(window) = unsafe { raw.cast::<NSWindow>().as_ref() } {
        for button in [
            Button::CloseButton,
            Button::MiniaturizeButton,
            Button::ZoomButton,
        ] {
            if let Some(view) = window.standardWindowButton(button) {
                view.setHidden(true);
            }
        }
        window.setCollectionBehavior(Behavior::MoveToActiveSpace | Behavior::FullScreenAuxiliary);
        window.setExcludedFromWindowsMenu(true);
    }
}

fn dismiss(app: &AppHandle, panel: &WebviewWindow) {
    let launcher = app.state::<Launcher>();
    let generation = {
        let Ok(mut session) = launcher.session.lock() else {
            return;
        };
        if session.source.take().is_none() {
            return;
        }
        session.generation
    };
    let _ = panel.emit_to(PANEL, "shell://command-dismiss", ());
    let _ = panel.hide();
    // Reuse the webview for repeated searches, but reclaim it once idle.
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let idle = app
                .state::<Launcher>()
                .session
                .lock()
                .is_ok_and(|s| s.source.is_none() && s.generation == generation);
            if idle {
                if let Some(panel) = app.get_webview_window(PANEL) {
                    let _ = panel.destroy();
                }
            }
        });
    });
}

pub fn dismiss_focused(app: &AppHandle) -> bool {
    if let Some(panel) = app
        .get_webview_window(PANEL)
        .filter(|w| w.is_focused().unwrap_or(false))
    {
        dismiss(app, &panel);
        return true;
    }
    false
}

fn deliver(target: &WebviewWindow, choice: Choice) -> Result<(), &'static str> {
    shell::bring_forward(target.app_handle(), target);
    target
        .emit_to(target.label(), "shell://command-choice", choice)
        .map_err(|_| DENIED)
}

pub fn launch(app: &AppHandle, assistant: bool) {
    if !assistant && dismiss_focused(app) {
        return;
    }
    let target = pair(app)
        .map(|(target, _)| target)
        .or_else(|| shell::focused_window(app))
        .filter(|w| w.label() != PANEL)
        .or_else(|| app.get_webview_window("main"));
    let Some(target) = target else {
        return;
    };
    let Some(url) = panel_url(app, &target) else {
        shell::bring_forward(app, &target);
        return;
    };
    if assistant {
        dismiss_focused(app);
        let _ = deliver(
            &target,
            Choice::Ask {
                prompt: String::new(),
            },
        );
        return;
    }
    if let Ok(mut session) = app.state::<Launcher>().session.lock() {
        session.generation = session.generation.wrapping_add(1);
        session.source = Some((target.label().to_owned(), url.clone()));
    }
    let result = if let Some(panel) = app.get_webview_window(PANEL) {
        if panel.url().ok().as_ref() == Some(&url) {
            let _ = panel.emit_to(PANEL, "shell://command-open", ());
            Ok(panel)
        } else {
            panel.navigate(url).map(|()| panel)
        }
    } else {
        let (width, height) = dimensions(&target, state::pref(app, "commandPreview", true));
        let panel_builder = WebviewWindowBuilder::new(app, PANEL, WebviewUrl::External(url))
            .title("Command Search");
        #[cfg(target_os = "macos")]
        let panel_builder = panel_builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true);
        #[cfg(windows)]
        let panel_builder = panel_builder.decorations(false);
        panel_builder
            .inner_size(width, height)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .closable(false)
            .accept_first_mouse(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .focused(false)
            .build()
            .inspect(|panel| {
                #[cfg(target_os = "macos")]
                style(panel);
                let handle = app.clone();
                panel.on_window_event(move |event| {
                    if matches!(event, tauri::WindowEvent::Focused(false)) {
                        if let Some(panel) = handle.get_webview_window(PANEL) {
                            dismiss(&handle, &panel);
                        }
                    }
                });
            })
    };
    match result {
        Ok(panel) => {
            let _ = panel.center();
            let _ = panel.show();
            let _ = panel.set_focus();
        }
        Err(error) => {
            log::warn!("Could not open Command Search: {error}");
            if let Ok(mut session) = app.state::<Launcher>().session.lock() {
                session.source = None;
            }
            shell::bring_forward(app, &target);
            let _ = target.emit_to(target.label(), "shell://quick-find", ());
        }
    }
}

fn settings_url(url: &Url, panel: &Url) -> bool {
    let Some(slug) = panel.path().strip_prefix("/command-search/") else {
        return false;
    };
    url.origin() == panel.origin()
        && valid_id(slug)
        && url.path() == format!("/w/{slug}/settings")
        && url
            .query_pairs()
            .find(|(k, _)| k == "section")
            // Preferences is also the default local settings landing page.
            .is_none_or(|(_, v)| v.is_empty() || v == "preferences")
}

pub fn handle(
    app: &AppHandle,
    window: &WebviewWindow,
    request: Request,
) -> Result<serde_json::Value, &'static str> {
    let launcher = app.state::<Launcher>();
    if window.label() != PANEL {
        let panel = panel_url(app, window).ok_or(DENIED)?;
        let mut bindings = launcher.bindings.lock().map_err(|_| DENIED)?;
        return match request {
            Request::Get => Ok(bindings.response(None)),
            Request::Configure { preferences }
                if settings_url(&window.url().map_err(|_| DENIED)?, &panel)
                    && window.is_focused().unwrap_or(false) =>
            {
                let error = bindings.apply(app, preferences).err();
                if error.is_none() {
                    state::set_pref(app, PREFS, serde_json::json!(bindings.current));
                }
                let response = bindings.response(error);
                drop(bindings);
                if error.is_none() {
                    let _ = app.emit("shell://command-settings", &response);
                }
                Ok(response)
            }
            _ => Err(DENIED),
        };
    }
    if matches!(request, Request::Close) {
        dismiss(app, window);
        return Ok(true.into());
    }
    let (target, url) = pair(app).ok_or(DENIED)?;
    if window.url().map_err(|_| DENIED)? != url || !window.is_visible().unwrap_or(false) {
        return Err(DENIED);
    }
    match request {
        Request::Resize { preview } => {
            let (width, height) = dimensions(window, preview);
            window
                .set_size(tauri::LogicalSize::new(width, height))
                .map_err(|_| DENIED)?;
            position_for_width(window, width);
            if state::pref(app, "commandPreview", true) != preview {
                state::set_pref(app, "commandPreview", preview.into());
            }
        }
        Request::Choose { choice } if choice.valid() && window.is_focused().unwrap_or(false) => {
            dismiss(app, window);
            deliver(&target, choice)?;
        }
        _ => return Err(DENIED),
    }
    Ok(true.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashSet;

    #[derive(Default)]
    struct Keys(RefCell<HashSet<HotKey>>);
    impl Registration for Keys {
        fn add(&self, key: HotKey) -> bool {
            self.0.borrow_mut().insert(key)
        }
        fn remove(&self, key: HotKey) {
            assert!(self.0.borrow_mut().remove(&key));
        }
    }

    #[test]
    fn status_item_uses_platform_default_and_keeps_either_explicit_preference() {
        // The Windows tray is visible on first run so a closed window can be
        // reopened from the notification area. The macOS menu item is opt-in.
        let defaults = Preferences::default();
        #[cfg(windows)]
        assert!(defaults.menu_bar);
        #[cfg(not(windows))]
        assert!(!defaults.menu_bar);
        for visible in [true, false] {
            let saved = Preferences {
                menu_bar: visible,
                ..defaults.clone()
            };
            let json = serde_json::to_value(&saved).unwrap();
            assert_eq!(json["menuBar"], visible);
            assert_eq!(serde_json::from_value::<Preferences>(json).unwrap(), saved);
        }
    }

    #[test]
    fn registration_is_opt_in_and_reversible() {
        let defaults = Preferences::default();
        let manager = Keys::default();
        assert_eq!(defaults.keys().unwrap(), [None, None]);
        let both = Preferences {
            enabled: true,
            ai_enabled: true,
            ..defaults.clone()
        };
        replace_keys(&manager, &defaults, &both).unwrap();
        assert_eq!(manager.0.borrow().len(), 2);
        let mut swapped = both.clone();
        std::mem::swap(&mut swapped.shortcut, &mut swapped.assistant);
        replace_keys(&manager, &both, &swapped).unwrap();
        assert_eq!(manager.0.borrow().len(), 2);
        replace_keys(&manager, &swapped, &defaults).unwrap();
        assert!(manager.0.borrow().is_empty());
    }

    #[test]
    fn registration_failure_keeps_active_keys_and_unwinds_partial_changes() {
        let manager = Keys::default();
        let first = Preferences {
            enabled: true,
            ..Default::default()
        };
        replace_keys(&manager, &Preferences::default(), &first).unwrap();
        assert!(manager.add(shortcut("Cmd+Shift+J").unwrap()));
        let previous = manager.0.borrow().clone();
        let next = Preferences {
            enabled: true,
            shortcut: if cfg!(windows) { "Cmd+Alt+K" } else { "Cmd+Ctrl+Alt+Space" }.into(),
            ai_enabled: true,
            ..Default::default()
        };
        assert_eq!(replace_keys(&manager, &first, &next), Err("assistantBusy"));
        assert_eq!(*manager.0.borrow(), previous);
        let same = Preferences {
            assistant: "Cmd+Shift+K".into(),
            ..first.clone()
        };
        assert_eq!(replace_keys(&manager, &first, &same), Err("duplicate"));
        assert_eq!(*manager.0.borrow(), previous);
    }

    #[test]
    fn shortcuts_are_bounded_and_canonical() {
        for s in [
            "a",
            "Cmd+A",
            "Alt+Shift+S",
            "Cmd+Cmd+K",
            "Cmd+Shift+Q",
            "Cmd+Ctrl+Space",
            "Cmd+Alt+MediaStop",
            "Ctrl+Cmd+Shift+V",
            "Cmd+Shift+KeyA",
            "Cmd+Alt+UP",
            "Cmd+Shift+;",
        ] {
            assert!(shortcut(s).is_none(), "{s}");
        }
        for s in [
            "Cmd+Shift+K",
            "Cmd+Ctrl+Shift+J",
            "Cmd+Alt+Shift+Space",
            "Cmd+Alt+V",
        ] {
            assert_eq!(
                shortcut(s).is_some(),
                !cfg!(windows) || !s.contains("Ctrl"),
                "{s}"
            );
        }
    }

    #[test]
    fn no_external_or_cross_workspace_routes_or_mutation_commands() {
        for p in [
            "",
            "/search?q=hello%20world",
            "/inbox",
            "/trash?q=%3F",
            "/settings?section=preferences&focus=commandSearch",
        ] {
            assert!(Choice::Route { path: p.into() }.valid());
        }
        for p in [
            "//example.com/",
            "/../..",
            "/w/b",
            "/trash/../settings",
            "/settings?delete",
            "/search#q",
            "/search\\",
            "/search?foo\n",
        ] {
            assert!(!Choice::Route { path: p.into() }.valid(), "{p}");
        }
        for id in ["", "a/b", "..", "bogus?q", "a%2Fb", "a+b", " /"] {
            assert!(!valid_id(id));
        }
        assert!(serde_json::from_str::<Request>(
            r#"{"action":"choose","choice":{"kind":"ask","prompt":"ok","submit":true}}"#
        )
        .is_err());
        assert!(
            serde_json::from_str::<Request>(r#"{"action":"choose","choice":{"kind":"exec"}}"#)
                .is_err()
        );
    }

    #[test]
    fn only_current_preferences_can_write() {
        let panel = Url::parse("http://127.0.0.1:3200/command-search/work").unwrap();
        for (path, allowed) in [
            (
                "/w/work/settings?section=preferences&focus=commandSearch",
                true,
            ),
            ("/w/work/settings?section=preferences", true),
            ("/w/work/settings?section=ai&section=preferences", false),
            ("/w/work/settings", true),
            ("/w/work/settings?section=profile", false),
            ("/w/work", false),
            ("/w/other/settings?section=preferences", false),
            (
                "http://127.0.0.1:3299/w/work/settings?section=preferences",
                false,
            ),
            (
                "https://example.com/w/work/settings?section=preferences",
                false,
            ),
        ] {
            assert_eq!(settings_url(&panel.join(path).unwrap(), &panel), allowed);
        }
    }
}
