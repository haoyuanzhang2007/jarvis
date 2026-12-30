// Build script: generates the Tauri context (icons, capabilities, permissions)
// and makes the sidecar path available to the Rust code at compile time.
//
// The shell's own commands are declared here so the ACL can name them
// (`allow-set-theme`, …) and a capability can hand them out. It has to be the
// app manifest that declares them: the installed app displays the *served* web
// app, which is a different, remote origin, and Tauri refuses an app command
// from a remote origin unless a capability grants it — the call comes back as
// `Command set_theme not allowed by ACL`. Declaring the manifest also puts
// local origins under the ACL, so `permissions/default.toml` re-grants the
// shell's own page the whole surface it used to reach implicitly.
//
// `commands::tests::every_command_is_declared_for_the_acl` fails if this list
// and the `#[tauri::command]`s drift apart.
fn main() {
    macos_modules();
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(APP_COMMANDS)),
    )
    .expect("failed to generate the Tauri context");

    // Rebuild when the sidecar changes, so `tauri dev` picks up a new server
    // binary without a manual `cargo clean`.
    println!("cargo:rerun-if-changed=binaries");
    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-changed=capabilities");
}

/// Every command the shell exposes — the `#[tauri::command]`s in `src/`, in the
/// order `generate_handler!` registers them.
const APP_COMMANDS: &[&str] = &[
    "desktop_info",
    "restart_server",
    "stop_server",
    "open_page_window",
    "desktop_notice",
    "read_chat_share",
    "read_chat_conversation",
    "desktop_search",
    "window_chrome",
    "open_data_dir",
    "open_data_subdir",
    "recent_logs",
    "log_file_path",
    "get_pref",
    "set_pref",
    "set_window_title",
    "set_zoom",
    "check_update",
    "set_database_url",
    "database_url",
    "set_decorations",
    "set_theme",
    "backup_now",
    "quit",
];

// The deployment target stays macOS 11. Older Macs can still import a text
// transcript. Swift guards SpeechAnalyzer at runtime and weak-links newer
// frameworks. A pre-26 SDK can build a text-only desktop shell.
fn macos_modules() {
    use std::{
        env,
        path::{Path, PathBuf},
        process::Command,
    };
    println!("cargo:rustc-check-cfg=cfg(meeting_speech)");
    println!("cargo:rustc-check-cfg=cfg(mac_share)");
    println!("cargo:rerun-if-changed=macos/ChatShare.swift");
    println!("cargo:rerun-if-changed=macos/PrivateChat.swift");
    println!("cargo:rerun-if-changed=../src/lib/chat-import/capture.js");
    println!("cargo:rerun-if-changed=macos/Notices.swift");
    println!("cargo:rerun-if-changed=macos/Meeting.swift");
    println!("cargo:rerun-if-changed=macos/MeetingAudio.swift");
    println!("cargo:rerun-if-changed=macos/SpeechPipeline.swift");
    println!("cargo:rerun-if-changed=Info.plist");
    println!("cargo:rerun-if-env-changed=DEVELOPER_DIR");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let xcrun = |args: &[&str]| -> Option<String> {
        let out = Command::new("xcrun").args(args).output().ok()?;
        out.status
            .success()
            .then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned())
    };
    let version = xcrun(&["--sdk", "macosx", "--show-sdk-version"])
        .and_then(|v| v.split('.').next()?.parse::<u32>().ok())
        .unwrap_or(0);
    if version < 26 {
        println!("cargo:warning=Apple local transcription requires macOS SDK 26 or newer");
    }
    if version < 13 {
        return;
    }
    let mut sources = vec!["macos/ChatShare.swift", "macos/PrivateChat.swift"];
    if version >= 26 {
        sources.extend([
            "macos/Notices.swift",
            "macos/Meeting.swift",
            "macos/MeetingAudio.swift",
            "macos/SpeechPipeline.swift",
        ]);
        println!("cargo:rustc-cfg=meeting_speech");
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,ScreenCaptureKit");
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let sdk = xcrun(&["--sdk", "macosx", "--show-sdk-path"]).unwrap();
    let compiler = xcrun(&["--find", "swiftc"]).unwrap();
    let tools = Path::new(&compiler).parent().unwrap().parent().unwrap();
    let arch = if env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "aarch64" {
        "arm64"
    } else {
        "x86_64"
    };
    let target = format!("{arch}-apple-macosx11.0");
    let status = Command::new(&compiler)
        .args([
            "-swift-version",
            "5",
            "-sdk",
            &sdk,
            "-parse-as-library",
            "-O",
            "-whole-module-optimization",
            "-module-name",
            "LatentSpeech",
            "-target",
            &target,
            "-emit-library",
            "-static",
        ])
        .args(sources)
        .arg("-o")
        .arg(out.join("liblatent_speech.a"))
        .status()
        .expect("run swiftc");
    assert!(
        status.success(),
        "compiling the native macOS modules failed"
    );
    println!("cargo:rustc-cfg=mac_share");
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-search=native={}/usr/lib/swift", sdk);
    println!(
        "cargo:rustc-link-search=native={}/lib/swift/macosx",
        tools.display()
    );
    println!("cargo:rustc-link-lib=static=latent_speech");
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
}
