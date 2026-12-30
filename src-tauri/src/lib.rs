//! The desktop shell's entry point.
//!
//! Boot order (each step is deliberate; see docs/DESKTOP.md):
//!  1. logging + data layout, so anything that fails afterwards is on disk
//!  2. plugins (single instance, store, log, opener, window state, shell…)
//!  3. native controls remain available even if the server fails
//!  4. **start the local server** and wait for `/api/health`
//!  5. point the window at it
//!
//! Keep the bundled portrait and recovery controls usable before the server
//! can answer. The default database is embedded. A failed launch can be
//! retried or pointed to a configured PostgreSQL server from this same window.

// The development launcher owns Next and Postgres. Packaged apps always
// use the supervised sidecar, regardless of any inherited environment.
fn hot_dev(app: &tauri::AppHandle) -> bool {
    cfg!(dev) && app.config().identifier == "app.latent.desktop.dev"
}

#[cfg(any(target_os = "macos", windows))]
mod agent_files;
#[cfg(mac_share)]
mod chat_share;
#[cfg(any(mac_share, windows))]
mod chat_source;
#[cfg(windows)]
mod windows_chat;
#[cfg(any(target_os = "macos", windows))]
mod command_search;
pub mod commands;
pub mod logging;
#[cfg(target_os = "macos")]
mod macos_titlebar;
#[cfg(any(target_os = "macos", windows))]
mod meeting;
pub mod navigation;
#[cfg(any(target_os = "macos", windows))]
mod notices;
pub mod secrets;
pub mod shell;
pub mod sidecar;
pub mod state;
#[cfg(windows)]
mod windows_accounts;
#[cfg(windows)]
mod windows_files;

use std::path::PathBuf;

use sidecar::{SidecarEvent, SidecarState};
use tauri::{Emitter, Manager, RunEvent};

/// Record panics somewhere a user (or a support engineer) can find them.
///
/// The release profile aborts on panic, so without this a shipped app that dies
/// during boot leaves no trace whatsoever: the user sees a window that never
/// opens, and there is nothing in `logs/` because logging had not started yet.
/// That is precisely what happened the first time this app was installed.
///
/// The report goes to the OS temp directory — always writable, and it exists
/// before any of the app's own directories do — and additionally next to the
/// app's logs when the data directory is known.
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let seconds = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_secs())
            .unwrap_or(0);
        let report = format!(
            "Jarvis {} — panic\nepoch: {seconds}\nversion: {}\nplatform: {}-{}\nthread: {:?}\n{info}\n\n",
            env!("CARGO_PKG_VERSION"),
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH,
            std::thread::current().name().unwrap_or("unnamed"),
        );

        let mut targets = vec![std::env::temp_dir().join("jarvis-panic.log")];
        if let Ok(dir) = std::env::var("LATENT_DATA_DIR") {
            if !dir.trim().is_empty() {
                let logs = PathBuf::from(dir).join("logs");
                let _ = std::fs::create_dir_all(&logs);
                targets.push(logs.join("panic.log"));
            }
        }
        for target in targets {
            if let Ok(mut file) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&target)
            {
                use std::io::Write as _;
                let _ = file.write_all(report.as_bytes());
            }
        }

        previous(info);
    }));
}

/// The theme value to hand to the served app.
///
/// Only the two concrete themes are passed through; `"system"` and anything
/// unrecognised become `"system"`, so a corrupt preference leaves the page
/// following the OS rather than pinned to a wrong look. Mirrors
/// `commands::theme_from_name`, which makes the same call for the window chrome.
fn theme_query(stored: &str) -> String {
    match stored {
        "light" | "dark" => stored.to_string(),
        _ => "system".to_string(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // First thing: a shipped app that dies during boot must leave a trace.
    install_panic_hook();

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // A second launch focuses the first window instead of starting a
            // second server against the same data directory.
            shell::show_main(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_filter(|label| label == "main")
                .build(),
        )
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(navigation::plugin())
        .manage(navigation::NavigationState::default())
        .manage(shell::WindowZoom::default())
        .manage(SidecarState::default())
        .invoke_handler(tauri::generate_handler![
            commands::desktop_info,
            commands::open_page_window,
            commands::desktop_notice,
            commands::read_chat_share,
            commands::read_chat_conversation,
            commands::desktop_search,
            commands::window_chrome,
            commands::restart_server,
            commands::stop_server,
            commands::set_database_url,
            commands::database_url,
            commands::open_data_dir,
            commands::open_data_subdir,
            commands::recent_logs,
            commands::log_file_path,
            commands::get_pref,
            commands::set_pref,
            commands::set_window_title,
            commands::set_zoom,
            commands::check_update,
            commands::set_decorations,
            commands::set_theme,
            commands::backup_now,
            commands::quit,
        ])
        .setup(|app| {
            let handle = app.handle().clone();

            // 1. data layout + file logging before anything else can fail.
            if let Some(dir) = state::data_dir(&handle) {
                if let Some(logs) = state::log_dir(&handle) {
                    logging::init_file_sink(logs);
                }
                let _ = sidecar::ensure_layout(&dir);
            }
            logging::line(
                &handle,
                "lifecycle",
                &format!(
                    "Jarvis {} starting on {}-{}",
                    handle.package_info().version,
                    std::env::consts::OS,
                    std::env::consts::ARCH
                ),
            );

            // 1b. Move the old plain-text database URL and session secret into
            //     the encrypted store before the server starts. A failure here
            //     is logged and the server start will fail closed rather than
            //     silently falling back to a new database/secret.
            if let Err(error) = state::migrate_plaintext_secrets(&handle) {
                logging::line(
                    &handle,
                    "lifecycle",
                    &format!("could not migrate plain-text secrets: {error}"),
                );
            }

            // 2. The macOS menu bar icon follows the command search preference.
            let menu = shell::build_menu(&handle)?;
            app.set_menu(menu)?;
            #[cfg(not(target_os = "macos"))]
            shell::build_tray(&handle)?;
            #[cfg(any(target_os = "macos", windows))]
            command_search::setup(&handle);
            app.on_menu_event(|app, event| shell::on_shell_command(app, event.id().as_ref()));

            // 3. the window is declared in `tauri.conf.json` (label "main") and
            //    loads the shell's own page (`frontendDist` = dist/index.html),
            //    which shows progress and, on failure, the database + retry
            //    controls. Declaring it in config and *not* rebuilding it here is
            //    deliberate: building a second window with the same label fails
            //    with "a webview with label `main` already exists".
            let window = app
                .get_webview_window("main")
                .ok_or("the main window is missing from tauri.conf.json")?;

            shell::restore_zoom(&window);

            #[cfg(target_os = "macos")]
            if app.config().app.windows.iter().any(|config| {
                config.label == "main" && config.title_bar_style == tauri::TitleBarStyle::Overlay
            }) {
                macos_titlebar::install(&window)?;
            }

            // Closing the window hides the app on macOS and quits elsewhere; the
            // server is stopped by the exit hook below either way.
            let window_for_close = window.clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if cfg!(target_os = "macos") {
                        api.prevent_close();
                        let _ = window_for_close.hide();
                    }
                }
            });

            // Paint the window chrome in the theme the workspace was last left
            // in — before the page loads, so the title bar never flashes the
            // desktop's theme over an app that disagrees with it. The webview
            // keeps the shell updated afterwards (`set_theme`).
            let stored_theme =
                state::pref::<String>(&handle, state::prefs::THEME, "system".to_string());
            if let Err(error) = commands::apply_theme(&handle, &stored_theme) {
                logging::line(
                    &handle,
                    "lifecycle",
                    &format!("could not apply the stored theme: {error}"),
                );
            }

            // The hot webview opens the same launch screen through devUrl.
            // Its launcher already has a ready server. Never start a second one.
            if hot_dev(&handle) {
                logging::line(&handle, "lifecycle", "using the development server");
                return Ok(());
            }

            // Only the bootstrap document changes location. After the health
            // handshake it reads the trusted port and theme from desktop_info.
            // A second navigate here would race location.replace and can
            // load the workspace twice or leave startup in the Back history.
            tauri::async_runtime::spawn(async move {
                if let Err(error) = sidecar::start(&handle).await {
                    logging::line(
                        &handle,
                        "lifecycle",
                        &format!("server failed to start: {error}"),
                    );
                    *handle.state::<SidecarState>().launch_stage.lock().await =
                        sidecar::LaunchStage::Failed;
                    let _ = handle.emit(
                        "sidecar://event",
                        SidecarEvent::Failed {
                            message: error.to_string(),
                        },
                    );
                }
            });

            Ok(())
        });

    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(navigation::recover_renderer);
    let builder = builder.on_window_event(|window, event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            shell::release_zoom(window);
            #[cfg(any(target_os = "macos", windows))]
            meeting::release_window(window.label());
        }
    });
    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building Jarvis");

    app.run(|app_handle, event| {
        #[cfg(target_os = "macos")]
        if matches!(
            event,
            RunEvent::Reopen {
                has_visible_windows: false,
                ..
            }
        ) {
            shell::show_main(app_handle);
        }
        if let RunEvent::ExitRequested { .. } | RunEvent::Exit = event {
            // Stop the server before the process disappears so database handles
            // are released cleanly (this is what makes the next launch instant).
            let handle = app_handle.clone();
            tauri::async_runtime::block_on(async move {
                sidecar::stop(&handle).await;
            });
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Only the two concrete themes travel to the page. `"system"` — and any
    /// value this build does not know, such as one written by a newer release —
    /// leaves the page following the OS instead of pinning a look the shell
    /// never asked for.
    #[test]
    fn only_a_concrete_theme_is_handed_to_the_page() {
        assert_eq!(theme_query("light"), "light");
        assert_eq!(theme_query("dark"), "dark");
        assert_eq!(theme_query("system"), "system");
        assert_eq!(theme_query(""), "system");
        assert_eq!(theme_query("solarized"), "system");
        assert_eq!(theme_query("DARK"), "system");
    }

    /// The value is read by the page from a query parameter, so it has to survive
    /// URL encoding intact and must never carry a character that could split the
    /// query string.
    #[test]
    fn the_handed_theme_is_url_safe() {
        for stored in ["light", "dark", "system", "nonsense"] {
            let value = theme_query(stored);
            let mut url = url::Url::parse("http://127.0.0.1:47821").expect("parse");
            url.query_pairs_mut().append_pair("theme", &value);
            let round_tripped = url
                .query_pairs()
                .find(|(key, _)| key == "theme")
                .map(|(_, value)| value.into_owned());
            assert_eq!(round_tripped.as_deref(), Some(value.as_str()));
            assert!(!value.contains('&') && !value.contains('=') && !value.contains('#'));
        }
    }
}
