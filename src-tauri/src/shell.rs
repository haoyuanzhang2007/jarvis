//! Native desktop menu, tray and window commands.

use std::collections::HashMap;
use std::sync::Mutex;

use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::commands;

/// Build the application menu (macOS gets the app submenu automatically).
pub fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let new_note = MenuItemBuilder::with_id("new-note", "New Page")
        .accelerator("CmdOrCtrl+N")
        .build(app)?;
    let quick_find = MenuItemBuilder::with_id("quick-find", "Quick Find…")
        .accelerator("CmdOrCtrl+K")
        .build(app)?;
    let search = MenuItemBuilder::with_id("search", "Search…")
        .accelerator("CmdOrCtrl+Shift+F")
        .build(app)?;
    let settings = MenuItemBuilder::with_id(
        "settings",
        if cfg!(target_os = "macos") {
            "Preferences…"
        } else {
            "Settings…"
        },
    )
    .accelerator("CmdOrCtrl+,")
    .build(app)?;

    // Settings lives in the app submenu on macOS (the platform convention) and in
    // File everywhere else — which also means the item is used on every platform,
    // rather than existing only for the macOS branch.
    #[cfg_attr(target_os = "macos", allow(unused_mut))]
    let mut file_builder = SubmenuBuilder::new(app, "File")
        .item(
            &MenuItemBuilder::with_id("new-tab", "New Tab")
                .accelerator("CmdOrCtrl+T")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("new-window", "New Window")
                .accelerator("CmdOrCtrl+Shift+N")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("reopen-tab", "Reopen Last Closed Tab")
                .accelerator("CmdOrCtrl+Shift+T")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("close-tab", "Close Tab")
                .accelerator("CmdOrCtrl+W")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("close-window", "Close Window")
                .accelerator("CmdOrCtrl+Shift+W")
                .build(app)?,
        )
        .separator()
        .item(&new_note)
        .separator()
        .item(&quick_find)
        .item(&search)
        .separator();
    #[cfg(not(target_os = "macos"))]
    {
        file_builder = file_builder.item(&settings).separator();
    }
    #[cfg(target_os = "macos")]
    {
        file_builder = file_builder
            .item(&MenuItemBuilder::with_id("command-search", "Command Search…").build(app)?)
            .item(&MenuItemBuilder::with_id("command-ai", "Chat with Jarvis").build(app)?)
            .separator()
            .item(
                &MenuItemBuilder::with_id("agent-files", "Add Files to Jarvis…")
                    .accelerator("CmdOrCtrl+Shift+O")
                    .build(app)?,
            )
            .separator();
    }
    #[cfg(not(target_os = "macos"))]
    let file_builder = file_builder
        .item(&MenuItemBuilder::with_id("print", "Print…").build(app)?)
        .separator()
        .quit();
    #[cfg(target_os = "macos")]
    let file_builder = file_builder.item(&MenuItemBuilder::with_id("print", "Print…").build(app)?);
    let file = file_builder.build()?;

    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .item(
            &MenuItemBuilder::with_id("copy-page-name", "Copy Name of Current Page")
                .accelerator("CmdOrCtrl+Alt+L")
                .build(app)?,
        )
        .paste()
        .select_all()
        .build()?;

    let data = SubmenuBuilder::new(app, "Data")
        .item(
            &MenuItemBuilder::with_id("open-data", "Open data folder")
                .accelerator("CmdOrCtrl+Shift+D")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("restart-server", "Restart local server")
                .enabled(!crate::hot_dev(app))
                .build(app)?,
        )
        .item(&MenuItemBuilder::with_id("diagnostics", "Diagnostics…").build(app)?)
        .separator()
        .item(
            &MenuItemBuilder::with_id("backup", "Back up now")
                .enabled(!crate::hot_dev(app))
                .accelerator("CmdOrCtrl+Shift+B")
                .build(app)?,
        )
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .item(
            &MenuItemBuilder::with_id("reload", "Reload")
                .accelerator("CmdOrCtrl+R")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("toggle-sidebar", "Show/Hide Sidebar")
                .accelerator("CmdOrCtrl+Backslash")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("zoom-in", "Zoom In")
                .accelerator("CmdOrCtrl+Equal")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("zoom-out", "Zoom Out")
                .accelerator("CmdOrCtrl+-")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("zoom-reset", "Actual Size")
                .accelerator("CmdOrCtrl+0")
                .build(app)?,
        )
        .separator()
        .fullscreen()
        .build()?;

    let history = SubmenuBuilder::new(app, "History")
        .item(
            &MenuItemBuilder::with_id("history-back", "Back")
                .accelerator("CmdOrCtrl+BracketLeft")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("history-forward", "Forward")
                .accelerator("CmdOrCtrl+BracketRight")
                .build(app)?,
        )
        .build()?;
    let windows = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize_with_text("Zoom")
        .separator()
        .item(
            &MenuItemBuilder::with_id("previous-tab", "Show Previous Tab")
                .accelerator("Ctrl+Shift+Tab")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("next-tab", "Show Next Tab")
                .accelerator("Ctrl+Tab")
                .build(app)?,
        );
    #[cfg(target_os = "macos")]
    let windows = windows.separator().bring_all_to_front();
    let windows = windows.build()?;
    let help = SubmenuBuilder::new(app, "Help")
        .item(&MenuItemBuilder::with_id("docs", "Open Help & Documentation").build(app)?)
        .item(&MenuItemBuilder::with_id("updates", "What’s New in Jarvis").build(app)?)
        .item(&MenuItemBuilder::with_id("shortcuts", "Keyboard Shortcuts").build(app)?);
    #[cfg(not(target_os = "macos"))]
    let help = help
        .separator()
        .item(&MenuItemBuilder::with_id("about", "About Jarvis").build(app)?)
        .item(&MenuItemBuilder::with_id("check-update", "Check for Updates…").build(app)?);
    let help = help.build()?;

    // macOS gets the conventional app submenu (Settings, Services, Hide, Quit).
    // Those predefined items — `services`, `hide`, `hide_others`, `show_all` —
    // are macOS-only in Tauri, and calling them on Windows/Linux fails, which
    // used to travel up through `setup()` into `.expect(...)`: an immediate,
    // message-less crash (0xC0000409) on a platform where the items make no
    // sense anyway.
    #[cfg(target_os = "macos")]
    let app_menu = SubmenuBuilder::new(app, "Jarvis")
        .item(&MenuItemBuilder::with_id("about", "About Jarvis").build(app)?)
        .item(&settings)
        .item(&MenuItemBuilder::with_id("check-update", "Check for Updates…").build(app)?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    let mut top: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = Vec::new();
    #[cfg(target_os = "macos")]
    top.push(&app_menu);
    top.extend([
        &file as &dyn tauri::menu::IsMenuItem<tauri::Wry>,
        &edit,
        &view,
        &history,
        &windows,
        &data,
        &help,
    ]);

    MenuBuilder::new(app).items(&top).build()
}

/// Handle a menu / tray click. Kept as one function so the two entry points
/// cannot drift.
pub fn on_shell_command(app: &AppHandle, id: &str) {
    #[cfg(target_os = "macos")]
    if matches!(id, "close-tab" | "close-window" | "quick-find")
        && crate::command_search::dismiss_focused(app)
    {
        return;
    }
    match id {
        #[cfg(target_os = "macos")]
        "command-search" | "command-ai" => crate::command_search::launch(app, id == "command-ai"),
        #[cfg(target_os = "macos")]
        "agent-files" => {
            if let Some(window) = focused_window(app) {
                crate::agent_files::request(app, window.label());
            }
        }
        "tray-show" => show_main(app),
        "new-window" => emit(app, "shell://new-window"),
        "previous-tab" => emit(app, "shell://previous-tab"),
        "next-tab" => emit(app, "shell://next-tab"),
        "history-back" => emit(app, "shell://history-back"),
        "history-forward" => emit(app, "shell://history-forward"),
        "toggle-sidebar" => emit(app, "shell://toggle-sidebar"),
        "copy-page-name" => emit(app, "shell://copy-page-name"),
        "print" => {
            if let Some(window) = focused_window(app) {
                let _ = window.print();
            }
        }
        "new-tab" => emit(app, "shell://new-tab"),
        "reopen-tab" => emit(app, "shell://reopen-tab"),
        "close-tab" => emit(app, "shell://close-tab"),
        "close-window" => {
            if let Some(window) = focused_window(app) {
                let _ = window.close();
            }
        }
        "new-note" => emit(app, "shell://new-note"),
        "quick-find" => emit(app, "shell://quick-find"),
        "search" => emit(app, "shell://search"),
        "settings" => emit(app, "shell://settings"),
        "diagnostics" => emit(app, "shell://diagnostics"),
        "backup" => emit(app, "shell://backup"),
        "shortcuts" => emit(app, "shell://shortcuts"),
        "about" => emit(app, "shell://about"),
        "docs" => emit(app, "shell://guide"),
        "updates" => emit(app, "shell://updates"),
        "open-data" => {
            tauri::async_runtime::spawn({
                let app = app.clone();
                async move {
                    let _ = commands::open_data_dir(app).await;
                }
            });
        }
        "restart-server" => {
            tauri::async_runtime::spawn({
                let app = app.clone();
                async move {
                    let _ = crate::sidecar::stop(&app).await;
                    let _ = crate::sidecar::start(&app).await;
                }
            });
        }
        "reload" => {
            if let Some(window) = focused_window(app) {
                let _ = window.reload();
            }
        }
        "zoom-in" => set_zoom(app, 1),
        "zoom-out" => set_zoom(app, -1),
        "zoom-reset" => set_zoom(app, 0),
        "check-update" => emit(app, "shell://check-update"),
        "quit" => {
            tauri::async_runtime::spawn({
                let app = app.clone();
                async move { crate::commands::quit(app).await }
            });
        }
        _ => {}
    }
}

pub(crate) fn focused_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.webview_windows()
        .into_values()
        .find(|window| window.is_focused().unwrap_or(false))
        .or_else(|| app.get_webview_window("main"))
}

pub(crate) fn bring_forward(app: &AppHandle, window: &tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    if !window.is_visible().unwrap_or(false) {
        let _ = window.show();
    }
    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    let _ = window.set_focus();
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        bring_forward(app, &window);
    }
}

fn emit(app: &AppHandle, event: &str) {
    use tauri::Emitter;
    if let Some(window) = focused_window(app) {
        if !window.is_focused().unwrap_or(false) {
            bring_forward(app, &window);
        }
        let _ = window.emit_to(window.label(), event, ());
    }
}

#[derive(Default)]
pub struct WindowZoom(Mutex<HashMap<String, i16>>);

fn zoom_steps(previous: i16, direction: i16) -> i16 {
    if direction == 0 {
        10
    } else {
        (previous + direction).clamp(5, 30)
    }
}

fn set_zoom(app: &AppHandle, direction: i16) {
    let Some(window) = focused_window(app) else {
        return;
    };
    let _ = zoom_window(&window, direction);
}

pub(crate) fn zoom_window(window: &tauri::WebviewWindow, direction: i16) -> Option<f64> {
    let zoom = window.state::<WindowZoom>();
    let mut levels = zoom.0.lock().ok()?;
    let next = zoom_steps(*levels.get(window.label()).unwrap_or(&10), direction);
    let factor = f64::from(next) / 10.;
    window.set_zoom(factor).ok()?;
    levels.insert(window.label().into(), next);
    Some(factor)
}

pub fn release_zoom(window: &tauri::Window) {
    if let Ok(mut levels) = window.state::<WindowZoom>().0.lock() {
        levels.remove(window.label());
    }
}

/// Install the tray on Windows and Linux, or when enabled in macOS preferences.
pub fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = MenuBuilder::new(app)
        .item(&MenuItemBuilder::with_id("tray-show", "Open Jarvis").build(app)?)
        .item(&MenuItemBuilder::with_id("new-note", "New Page").build(app)?)
        .item(&MenuItemBuilder::with_id("quick-find", "Quick Find…").build(app)?);
    #[cfg(target_os = "macos")]
    let menu = menu
        .item(&MenuItemBuilder::with_id("command-search", "Command Search…").build(app)?)
        .item(&MenuItemBuilder::with_id("command-ai", "Chat with Jarvis").build(app)?);
    let menu = menu
        .separator()
        .item(
            &MenuItemBuilder::with_id("restart-server", "Restart local server")
                .enabled(!crate::hot_dev(app))
                .build(app)?,
        )
        .item(&MenuItemBuilder::with_id("open-data", "Open data folder").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("check-update", "Check for updates…").build(app)?)
        .item(&MenuItemBuilder::with_id("quit", "Quit Jarvis").build(app)?)
        .build()?;

    let tray = TrayIconBuilder::with_id("main")
        .tooltip(if crate::hot_dev(app) { "Jarvis Dev" } else { "Jarvis" })
        .menu(&menu)
        // Tray and application menus share Tauri's global event list.
        // Only app.on_menu_event registers the dispatcher.
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_tray_icon_event(|tray, event| {
            if !cfg!(target_os = "macos")
                && matches!(
                    event,
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    }
                )
            {
                show_main(tray.app_handle());
            }
        });
    // macOS tints the alpha mask. Reusing the Dock tile here would turn
    // the entire cream background into a solid square in the menu bar.
    #[cfg(target_os = "macos")]
    let tray = tray
        .icon(tauri::image::Image::from_bytes(include_bytes!(
            "../icons/tray.png"
        ))?)
        .icon_as_template(true);
    #[cfg(not(target_os = "macos"))]
    let tray = match app.default_window_icon() {
        Some(icon) => tray.icon(icon.clone()),
        None => tray,
    };
    tray.build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn zoom_uses_whole_steps_and_can_be_reset_at_the_limits() {
        assert_eq!(zoom_steps(10, 1), 11);
        assert_eq!(zoom_steps(11, -1), 10);
        assert_eq!(zoom_steps(30, 1), 30);
        assert_eq!(zoom_steps(5, -1), 5);
        assert_eq!(zoom_steps(30, 0), 10);
    }
}
