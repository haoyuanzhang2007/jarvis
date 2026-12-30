//! A user can give one chat turn access to specific documents. The
//! webview never gets a path, file contents or an OS command. Only the native picker
//! selects paths. The local server consumes each private grant once.
#[cfg(target_os = "macos")]
use objc2::MainThreadMarker;
#[cfg(target_os = "macos")]
use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
#[cfg(target_os = "macos")]
use objc2_foundation::{NSArray, NSString};
use rand::RngCore;
use serde::Serialize;
use std::fs::{self, DirBuilder, OpenOptions};
use std::io::{self, Write};
#[cfg(target_os = "macos")]
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use url::Url;

const TEXT: &[&str] = &["md", "markdown", "mdown", "txt", "csv", "tsv"];
const DOCUMENTS: &[&str] = &["pdf", "docx", "pptx", "xlsx", "zip"];
const MEDIA: &[&str] = &[
    "jpg", "jpeg", "png", "gif", "webp", "avif", "mp4", "mov", "webm", "mp3", "m4a", "aac", "ogg",
    "wav", "flac",
];
pub(crate) const MAX_FILES: usize = 5;
const MAX_BYTES: u64 = 1024 * 1024;
const MAX_AGE: Duration = Duration::from_secs(30 * 60);
const EVENT: &str = "agent://attachments";
static PICKING: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Serialize)]
struct Attachment {
    handle: String,
    name: String,
    size: u64,
    editable: bool,
}

#[derive(Clone, Serialize)]
struct Selection {
    files: Vec<Attachment>,
    skipped: usize,
}

fn is_document(path: &Path, data: &Path, size: u64) -> bool {
    let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
        return false;
    };
    let Some(extension) = path.extension().and_then(|s| s.to_str()) else {
        return false;
    };
    let suffix = extension.to_ascii_lowercase();
    let text = TEXT.contains(&suffix.as_str()) && size <= MAX_BYTES;
    let document = DOCUMENTS.contains(&suffix.as_str()) && size <= MAX_BYTES * 16;
    let media = MEDIA.contains(&suffix.as_str()) && size > 0 && size <= MAX_BYTES * 10;
    (text || document || media)
        && !path.starts_with(data)
        && !name.contains(char::is_control)
        && !path
            .components()
            .any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
}

// A new native grant is required for original-file Office editing.
// Existing read-only grants can never be promoted by a webview payload.
fn editable_document(path: &Path, size: u64, mode: u32) -> bool {
    let Some(ext) = path.extension().and_then(|s| s.to_str()) else {
        return false;
    };
    let suffix = ext.to_ascii_lowercase();
    mode & 0o200 != 0
        && ((TEXT.contains(&suffix.as_str()) && size <= MAX_BYTES)
            || (matches!(suffix.as_str(), "docx" | "pptx" | "xlsx") && size <= 2 * MAX_BYTES))
}

pub(crate) fn private_folder(data: &Path) -> io::Result<PathBuf> {
    let folder = data.join("agent-attachments");
    #[cfg_attr(windows, allow(unused_mut))]
    let mut builder = DirBuilder::new();
    #[cfg(unix)]
    builder.mode(0o700);
    match builder.create(&folder) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e),
    }
    #[cfg(windows)]
    crate::windows_files::protect(&folder)?;
    #[cfg(unix)]
    let meta = fs::symlink_metadata(&folder)?;
    #[cfg(unix)]
    if !meta.is_dir() || meta.mode() & 0o077 != 0 || meta.uid() != fs::metadata(data)?.uid() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    // Dismissed or expired attachments should not leave a path registry.
    for entry in fs::read_dir(&folder)?.flatten() {
        let name = entry.file_name();
        let Some(id) = name.to_str().and_then(|s| {
            s.strip_suffix(".grant")
                .or_else(|| s.strip_suffix(".download"))
        }) else {
            continue;
        };
        if id.len() != 64 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        if let Ok(meta) = fs::symlink_metadata(entry.path()) {
            if meta.is_file()
                && meta
                    .modified()
                    .ok()
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|age| age > MAX_AGE)
            {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    Ok(folder)
}

fn exclusive_output() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    options.mode(0o600);
    options
}

fn grant(data: &Path, folder: &Path, slug: &str, selected: &Path) -> io::Result<Attachment> {
    #[cfg(windows)]
    let (path, data_dir, identity) = {
        use crate::windows_files::{checked_file, normal_path};
        let path = normal_path(selected)?;
        let real = normal_path(&selected.canonicalize()?)?;
        let data = normal_path(&data.canonicalize()?)?;
        let lower = real.to_string_lossy().to_lowercase();
        if path.to_string_lossy().to_lowercase() != lower
            || Path::new(&lower).starts_with(data.to_string_lossy().to_lowercase())
        {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        let (_, info) = checked_file(selected)?;
        (real, data, info)
    };
    #[cfg(windows)]
    let data = data_dir.as_path();
    #[cfg(unix)]
    let path = selected.canonicalize()?;
    let meta = fs::symlink_metadata(selected)?;
    #[cfg(unix)]
    if meta.nlink() != 1 || meta.mode() & 0o7111 != 0 || meta.uid() != fs::metadata(folder)?.uid() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    if !meta.is_file()
        || !is_document(&path, data, meta.len())
        || !is_document(selected, data, meta.len())
    {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or(io::ErrorKind::InvalidInput)?
        .to_owned();
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let handle = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
    // Numeric inode values on APFS can be larger than JS safe integers.
    #[cfg(unix)]
    let (mode, dev, ino, modified) = (
        meta.mode(),
        meta.dev(),
        meta.ino(),
        i128::from(meta.mtime()) * 1_000_000_000 + i128::from(meta.mtime_nsec()),
    );
    #[cfg(windows)]
    let (mode, dev, ino, modified) = {
        // libuv exposes the low volume serial and the 64-bit NTFS file ID.
        let ft = identity.ftLastWriteTime;
        let ticks = (i128::from(ft.dwHighDateTime) << 32) | i128::from(ft.dwLowDateTime);
        (
            if meta.permissions().readonly() {
                0
            } else {
                0o200
            },
            identity.dwVolumeSerialNumber,
            (u64::from(identity.nFileIndexHigh) << 32) | u64::from(identity.nFileIndexLow),
            (ticks - 116_444_736_000_000_000) * 100,
        )
    };
    let editable = editable_document(&path, meta.len(), mode);
    let descriptor = serde_json::json!({
        "path": path.to_str().ok_or(io::ErrorKind::InvalidInput)?,
        "slug": slug, "dev": dev.to_string(), "ino": ino.to_string(),
        "modified": modified.to_string(),
        "size": meta.len(), "editable": editable,
    });
    let target = folder.join(format!("{handle}.grant"));
    let mut file = exclusive_output().open(&target)?;
    if let Err(e) = file
        .write_all(descriptor.to_string().as_bytes())
        .and_then(|_| file.sync_all())
    {
        let _ = fs::remove_file(target);
        return Err(e);
    }
    Ok(Attachment {
        handle,
        name,
        size: meta.len(),
        editable,
    })
}

#[cfg(target_os = "macos")]
fn choose(mtm: MainThreadMarker) -> Option<(Vec<PathBuf>, usize)> {
    let panel = NSOpenPanel::openPanel(mtm);
    panel.setCanChooseDirectories(false);
    panel.setCanCreateDirectories(false);
    panel.setCanChooseFiles(true);
    panel.setResolvesAliases(false);
    panel.setAllowsMultipleSelection(true);
    panel.setAllowsOtherFileTypes(false);
    let extensions = TEXT
        .iter()
        .chain(DOCUMENTS)
        .chain(MEDIA)
        .map(|ext| NSString::from_str(ext))
        .collect::<Vec<_>>();
    // Also supports the deployment target on which UTType is unavailable.
    #[allow(deprecated)]
    panel.setAllowedFileTypes(Some(&NSArray::from_retained_slice(&extensions)));
    panel.setTitle(Some(&NSString::from_str("Add files to Jarvis")));
    panel.setPrompt(Some(&NSString::from_str("Attach")));
    panel.setMessage(Some(&NSString::from_str(
        "Attach up to 5 files to one Codex message. Text and CSV/TSV up to 1 MB, Office up to 2 MB can be edited with Undo. Office/PDF/ZIP up to 16 MB are readable. Images up to 10 MB can be viewed. Files up to 10 MB, including audio and video, can be copied into a page.",
    )));
    if panel.runModal() != NSModalResponseOK {
        return None;
    }
    let urls = panel.URLs();
    let count = urls.count();
    let paths = (0..count.min(MAX_FILES))
        .filter_map(|i| {
            let url = urls.objectAtIndex(i);
            if url.isFileURL() {
                url.to_file_path()
            } else {
                None
            }
        })
        .collect();
    Some((paths, count))
}

pub(crate) fn workspace_at(url: &Url, active: Option<&Url>, dev: bool) -> Option<String> {
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    if !active.is_some_and(|a| a.origin() == url.origin()) && !(dev && url.port() == Some(3200)) {
        return None;
    }
    let mut parts = url.path_segments()?;
    if parts.next()? != "w" {
        return None;
    }
    let slug = parts.next()?;
    (!slug.is_empty() && slug.len() <= 200).then(|| slug.to_owned())
}

fn current<R: Runtime>(app: &AppHandle<R>, label: &str) -> Option<String> {
    let window = app.get_webview_window(label)?;
    let url = window.url().ok()?;
    let server = crate::navigation::active_origin(app);
    let dev = cfg!(dev) && app.config().identifier == "app.latent.desktop.dev";
    workspace_at(&url, server.as_ref(), dev)
}

pub fn request<R: Runtime>(app: &AppHandle<R>, label: &str) {
    let label = label.to_owned();
    if PICKING.swap(true, Ordering::AcqRel) {
        return;
    }
    let handle = app.clone();
    // Return from the navigation delegate before starting a modal event loop.
    tauri::async_runtime::spawn_blocking(move || {
        let app = handle.clone();
        let submitted = handle.run_on_main_thread(move || {
            let selected = current(&app, &label).and_then(|slug| {
                #[cfg(target_os = "macos")]
                let (paths, count) = choose(MainThreadMarker::new()?)?;
                #[cfg(windows)]
                let (paths, count) = crate::windows_files::choose(
                    app.get_webview_window(&label)?.hwnd().ok()?.0,
                    &[TEXT, DOCUMENTS, MEDIA].concat(),
                )?;
                Some((slug, paths, count))
            });
            PICKING.store(false, Ordering::Release);
            let Some((slug, paths, count)) = selected else {
                return;
            };
            tauri::async_runtime::spawn_blocking(move || {
                let directory = crate::state::data_dir(&app).and_then(|d| d.canonicalize().ok());
                let mut files = Vec::new();
                if let Some(data) = directory {
                    if let Ok(folder) = private_folder(&data) {
                        for path in paths {
                            if let Ok(picked) = grant(&data, &folder, &slug, &path) {
                                files.push(picked);
                            }
                        }
                    }
                }
                if current(&app, &label).as_ref() == Some(&slug) {
                    let skipped = count.saturating_sub(files.len());
                    let _ = app.emit_to(label.as_str(), EVENT, Selection { files, skipped });
                }
            });
        });
        if submitted.is_err() {
            PICKING.store(false, Ordering::Release);
        }
    });
}

const DOWNLOAD_EVENT: &str = "agent://download";
const MAX_PAGE_EXPORT: u64 = 64 * 1024 * 1024;
const MAX_TYPESET_PDF: u64 = 16 * 1024 * 1024;
const OUTPUT_FORMATS: &[&str] = &[
    "md", "txt", "csv", "tsv", "pdf", "docx", "xlsx", "pptx", "png", "svg",
];

fn take_download(data: &Path, slug: &str, handle: &str) -> io::Result<(String, Vec<u8>)> {
    use std::io::Read;
    let denied = || io::Error::from(io::ErrorKind::PermissionDenied);
    if handle.len() != 64 || !handle.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(denied());
    }
    let folder = private_folder(data)?;
    let source = folder.join(format!("{handle}.download"));
    let meta = fs::symlink_metadata(&source)?;
    #[cfg(unix)]
    if meta.nlink() != 1 || meta.mode() & 0o7177 != 0 || meta.uid() != fs::metadata(&folder)?.uid()
    {
        return Err(denied());
    }
    if !meta.is_file()
        || meta.len() > MAX_PAGE_EXPORT + 512
        || !meta
            .modified()?
            .elapsed()
            .is_ok_and(|age| age <= Duration::from_secs(120))
    {
        return Err(denied());
    }
    #[cfg(windows)]
    let (file, _) = crate::windows_files::checked_file(&source)?;
    #[cfg(unix)]
    let file = fs::File::open(&source)?;
    #[cfg(unix)]
    let opened = file.metadata()?;
    #[cfg(unix)]
    if !opened.is_file() || opened.dev() != meta.dev() || opened.ino() != meta.ino() {
        return Err(denied());
    }
    let mut payload = Vec::with_capacity(meta.len() as usize);
    file.take(meta.len() + 1).read_to_end(&mut payload)?;
    if payload.len() as u64 != meta.len() {
        return Err(denied());
    }
    let mut parts = payload.splitn(3, |b| *b == b'\n');
    let header = parts.next().ok_or_else(denied)?;
    // A literal colon is impossible in the URI-encoded workspace name used
    // by assistant files. Never infer this permission from a file extension.
    let page_export = header.strip_prefix(b"page-export-v1:");
    if page_export.unwrap_or(header) != slug.as_bytes() {
        return Err(denied());
    }
    let name = std::str::from_utf8(parts.next().ok_or_else(denied)?).map_err(|_| denied())?;
    let bytes = parts.next().ok_or_else(denied)?;
    let extension = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .ok_or_else(denied)?;
    let chart = name.starts_with("Chart-");
    // Only the local typesetter uses these fixed filenames. Keep the
    // existing budgets and extension checks for every other download.
    let tex = name == "LaTeX.tex"
        && bytes.len() <= 512 * 1024
        && !bytes.contains(&0)
        && std::str::from_utf8(bytes).is_ok();
    let typeset_pdf = name == "LaTeX.pdf" && bytes.starts_with(b"%PDF-");
    let valid = if page_export.is_some() {
        bytes.len() as u64 <= MAX_PAGE_EXPORT
            && match extension {
                "md" | "csv" | "json" => !bytes.contains(&0) && std::str::from_utf8(bytes).is_ok(),
                "html" => {
                    bytes.starts_with(b"<!doctype html>") && std::str::from_utf8(bytes).is_ok()
                }
                "pdf" => bytes.starts_with(b"%PDF-"),
                "zip" => bytes.starts_with(b"PK\x03\x04"),
                _ => false,
            }
    } else {
        (OUTPUT_FORMATS.contains(&extension) || tex)
            && bytes.len() as u64
                <= if typeset_pdf {
                    MAX_TYPESET_PDF
                } else {
                    MAX_BYTES * 3
                }
    };
    if !valid
        || (extension == "png" && !(chart && bytes.starts_with(b"\x89PNG\r\n\x1a\n")))
        || (extension == "svg" && !(chart && bytes.starts_with(b"<svg ")))
        || name.len() > 180
        || name.starts_with('.')
        || name.contains(['/', '\\', ':'])
        || name.contains("..")
        || name.contains(char::is_control)
        || name
            .chars()
            .any(|c| matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        || bytes.is_empty()
    {
        return Err(denied());
    }
    // Concurrent consumers cannot both unlink the same one-time payload.
    fs::remove_file(source)?;
    Ok((name.to_owned(), bytes.to_vec()))
}

fn save_copy(folder: &Path, name: &str, bytes: &[u8]) -> io::Result<PathBuf> {
    if !fs::symlink_metadata(folder)?.is_dir()
        || Path::new(name).file_name().and_then(|s| s.to_str()) != Some(name)
    {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    #[cfg(windows)]
    if name.contains(['<', '>', '|', '"', '?', '*'])
        || matches!(
            name.split('.')
                .next()
                .unwrap_or_default()
                .trim_end()
                .to_ascii_uppercase()
                .as_str(),
            "CON"
                | "NUL"
                | "AUX"
                | "PRN"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        )
    {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let (stem, ext) = name.rsplit_once('.').ok_or(io::ErrorKind::InvalidInput)?;
    for n in 0..1000 {
        let target = if n == 0 {
            folder.join(name)
        } else {
            folder.join(format!("{stem} ({n}).{ext}"))
        };
        let mut file = match exclusive_output().open(&target) {
            Ok(f) => f,
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        };
        if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
            // Do not remove another file if the destination changed mid-write.
            #[cfg(unix)]
            if let (Ok(a), Ok(b)) = (file.metadata(), fs::symlink_metadata(&target)) {
                if a.dev() == b.dev() && a.ino() == b.ino() {
                    let _ = fs::remove_file(target);
                }
            }
            return Err(error);
        }
        return Ok(target);
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

/// Only a private, short-lived payload for the active local workspace can
/// reach the system Downloads directory. Existing files are never replaced.
pub fn download<R: Runtime>(app: &AppHandle<R>, label: &str, handle: &str) {
    let label = label.to_owned();
    let app = app.clone();
    let token = handle.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let saved = (|| {
            let slug = current(&app, &label)?;
            let data = crate::state::data_dir(&app)?.canonicalize().ok()?;
            let (name, bytes) = take_download(&data, &slug, &token).ok()?;
            let downloads = app.path().download_dir().ok()?;
            if current(&app, &label).as_ref() != Some(&slug) {
                return None;
            }
            save_copy(&downloads, &name, &bytes).ok()
        })();
        let _ = app.emit_to(label.as_str(), DOWNLOAD_EVENT, saved.is_some());
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use std::os::unix::fs::{symlink, PermissionsExt};

    #[test]
    fn only_a_workspace_on_the_active_origin_can_receive_a_selection() {
        let origin = Url::parse("http://127.0.0.1:43911/").unwrap();
        let check = |url: &str, dev| workspace_at(&Url::parse(url).unwrap(), Some(&origin), dev);
        assert_eq!(
            check("http://127.0.0.1:43911/w/a/page", false).as_deref(),
            Some("a")
        );
        assert_eq!(
            check("http://127.0.0.1:3200/w/a", true).as_deref(),
            Some("a")
        );
        for url in [
            "http://127.0.0.1:3200/w/test",
            "http://localhost:43911/w/test",
            "https://127.0.0.1:43911/w/test",
            "http://127.0.0.1:43911/login",
            "tauri://localhost/w/test",
        ] {
            assert!(check(url, false).is_none());
        }
    }

    #[test]
    fn downloads_are_scoped_single_use_and_preserve_existing_files() {
        let root =
            std::env::temp_dir().join(format!("latent-download-{:016x}", rand::random::<u64>()));
        fs::create_dir(&root).unwrap();
        let data = root.join("data");
        fs::create_dir(&data).unwrap();
        let folder = private_folder(&data).unwrap();
        let token = "e".repeat(64);
        let source = folder.join(format!("{token}.download"));
        let create = |text: &str| {
            let mut f = exclusive_output().open(&source).unwrap();
            f.write_all(text.as_bytes()).unwrap();
        };
        create("personal\n测试.csv\nA,B\n1,2");
        assert!(take_download(&data, "other", &token).is_err());
        assert!(take_download(&data, "personal", "../file").is_err());
        let (name, bytes) = take_download(&data, "personal", &token).unwrap();
        assert_eq!(bytes, b"A,B\n1,2");
        assert!(take_download(&data, "personal", &token).is_err());
        fs::write(root.join(&name), b"before").unwrap();
        let target = save_copy(&root, &name, &bytes).unwrap();
        assert_eq!(target, root.join("测试 (1).csv"));
        assert_eq!(fs::read(target).unwrap(), bytes);
        assert_eq!(fs::read(root.join(&name)).unwrap(), b"before");
        create("personal\nChart-Plot.svg\n<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
        let (chart_name, _) = take_download(&data, "personal", &token).unwrap();
        assert_eq!(chart_name, "Chart-Plot.svg");
        create("personal\nLaTeX.tex\n\\documentclass{article}\n中文");
        let (tex_name, bytes) = take_download(&data, "personal", &token).unwrap();
        assert_eq!(tex_name, "LaTeX.tex");
        assert_eq!(bytes, "\\documentclass{article}\n中文".as_bytes());
        let large = "x".repeat(3 * 1024 * 1024);
        create(&format!("personal\nLaTeX.pdf\n%PDF-1.6\n{large}"));
        assert!(take_download(&data, "personal", &token).is_ok());
        create(&format!("personal\nother.pdf\n%PDF-1.6\n{large}"));
        assert!(take_download(&data, "personal", &token).is_err());
        fs::remove_file(&source).unwrap();
        for (filename, contents) in [
            ("Field notes.html", "<!doctype html><title>Notes</title>"),
            ("页面.zip", "PK\x03\x04archive"),
            ("Report.pdf", "%PDF-1.5\nbody"),
            ("Notes.json", "{}"),
            ("Long.md", large.as_str()),
        ] {
            create(&format!("page-export-v1:personal\n{filename}\n{contents}"));
            assert!(take_download(&data, "other", &token).is_err());
            assert_eq!(
                take_download(&data, "personal", &token).unwrap().0,
                filename
            );
        }
        for invalid in [
            "personal\nFile.html\n<!doctype html>",
            "personal\nFile.zip\nPK\x03\x04",
            "page-export-v1:personal\n../file.md\npage",
            "page-export-v1:personal\nUnsafe.zip\nbad",
            "page-export-v1:personal\nUnsafe.html\nbad",
            "page-export-v1:personal\nUnsafe.pdf\nbad",
            "page-export-v1:personal\nRun.command\nmissing",
            "page-export-v1:personal\nFile.txt\ntext",
        ] {
            create(invalid);
            assert!(take_download(&data, "personal", &token).is_err());
            fs::remove_file(&source).unwrap();
        }
        for bad in [
            "other.tex",
            "../secret.pdf",
            ".hidden.txt",
            "script.command",
            "unsafe.svg",
            "Chart-invalid.png",
            "bad/notes.md",
            "test:note.md",
        ] {
            create(&format!("personal\n{bad}\ntext"));
            assert!(take_download(&data, "personal", &token).is_err());
            fs::remove_file(&source).unwrap();
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_writable_office_originals_in_budget_get_an_edit_grant() {
        for ext in ["xlsx", "DOCX", "Pptx"] {
            let name = format!("document.{ext}");
            let path = Path::new(&name);
            assert!(editable_document(path, MAX_BYTES * 2, 0o600));
            assert!(!editable_document(path, MAX_BYTES * 2 + 1, 0o600));
            assert!(!editable_document(path, MAX_BYTES, 0o400));
        }
        for name in ["test.pdf", "plan.zip", "macro.xlsm", "notes.js"] {
            assert!(!editable_document(Path::new(name), 100, 0o600));
        }
    }

    #[test]
    fn limits_differ_for_read_only_and_editable_documents() {
        let data = Path::new("/app/data");
        for suffix in ["pdf", "DOCX", "pptx", "Xlsx", "ZIP"] {
            let name = format!("/documents/notes.{suffix}");
            assert!(is_document(Path::new(&name), data, MAX_BYTES * 16));
            assert!(!is_document(Path::new(&name), data, MAX_BYTES * 16 + 1));
        }
        assert!(is_document(Path::new("/a.csv"), data, MAX_BYTES));
        assert!(!is_document(Path::new("/a.md"), data, MAX_BYTES + 1));
        assert!(!is_document(Path::new("/hidden/.a.pdf"), data, 100));
        assert!(!is_document(Path::new("/app/data/a.pdf"), data, 100));
        assert!(!is_document(Path::new("/documents/a.xlsm"), data, 100));
    }

    #[test]
    fn media_grants_are_read_only_and_size_bounded() {
        let data = Path::new("/app/data");
        for suffix in MEDIA {
            let name = format!("/documents/media.{}", suffix.to_ascii_uppercase());
            let path = Path::new(&name);
            assert!(!is_document(path, data, 0));
            assert!(is_document(path, data, MAX_BYTES * 10));
            assert!(!is_document(path, data, MAX_BYTES * 10 + 1));
            assert!(!editable_document(path, 100, 0o600));
        }
        for path in [
            "/private/img.svg",
            "/app/data/icon.png",
            "/docs/.vault/a.jpg",
        ] {
            assert!(!is_document(Path::new(path), data, 20));
        }
    }

    #[cfg(unix)]
    #[test]
    fn only_a_single_regular_document_produces_a_pathless_handle() {
        let root =
            std::env::temp_dir().join(format!("latent-panel-{:016x}", rand::random::<u64>()));
        fs::create_dir(&root).unwrap();
        let data = root.join("data");
        fs::create_dir(&data).unwrap();
        let folder = private_folder(&data).unwrap();
        let file = root.join("笔记.md");
        fs::write(&file, "hello").unwrap();
        let picked = grant(&data, &folder, "personal", &file).unwrap();
        assert_eq!(picked.name, "笔记.md");
        assert_eq!(picked.size, 5);
        assert!(picked.editable);
        assert_eq!(picked.handle.len(), 64);
        assert!(!serde_json::to_string(&picked).unwrap().contains('/'));
        let entry = folder.join(format!("{}.grant", picked.handle));
        assert_eq!(
            fs::metadata(entry).unwrap().permissions().mode() & 0o777,
            0o600
        );
        for path in [
            root.join(".private.txt"),
            root.join("test.js"),
            data.join("db.csv"),
        ] {
            fs::write(&path, "example").unwrap();
            assert!(grant(&data, &folder, "personal", &path).is_err());
        }
        let link = root.join("other.md");
        symlink(&file, &link).unwrap();
        assert!(grant(&data, &folder, "personal", &link).is_err());
        fs::hard_link(&file, root.join("alias.md")).unwrap();
        assert!(grant(&data, &folder, "personal", &file).is_err());
        fs::remove_dir_all(&root).unwrap();
    }
}
