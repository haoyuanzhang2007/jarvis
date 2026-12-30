//! A dedicated in-private WebView2. It has no Tauri bridge, no download
//! permissions, and no access to the local app's cookies, commands or files.
//! Only the pasted conversation can be read, never an identity provider.
use crate::chat_source::{allowed_browser_site, here, private_url, share_id};
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{ipc::Response, AppHandle, Manager, WebviewWindow, WindowEvent};
use tokio::sync::oneshot;
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::core::HSTRING;
use wry::{WebView, WebViewBuilder, WebViewExtWindows};

const DENIED: &str = "Chat import is unavailable in this window.";
const MAX_BYTES: usize = 12 * 1024 * 1024;
static ACTIVE: Mutex<Option<String>> = Mutex::new(None);
static RECENT: Mutex<Vec<Instant>> = Mutex::new(Vec::new());
thread_local! {
    // The COM objects never leave the UI thread.
    static READER: RefCell<Option<(String, WebView)>> = const { RefCell::new(None) };
}

fn active(key: &str) -> bool {
    ACTIVE.lock().is_ok_and(|v| v.as_deref() == Some(key))
}

fn cancel(app: &AppHandle, key: &str) {
    if let Ok(mut current) = ACTIVE.lock() {
        if current.as_deref() != Some(key) {
            return;
        }
        *current = None;
    }
    let key = key.to_owned();
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        READER.with(|slot| {
            let remove = slot.borrow().as_ref().is_some_and(|s| s.0 == key);
            if remove {
                let reader = slot.borrow_mut().take();
                drop(reader);
                if let Some(window) = handle.get_window("jarvis-chat-reader") {
                    let _ = window.destroy();
                }
            }
        });
    });
}

fn start(app: &AppHandle, key: &str, url: &str) -> Result<(), String> {
    let window = tauri::window::WindowBuilder::new(app, "jarvis-chat-reader")
        .title("Jarvis · ChatGPT · 登录后自动导入，关闭即取消")
        .inner_size(1080., 820.)
        .min_inner_size(460., 480.)
        .center()
        .build()
        .map_err(|_| DENIED)?;
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| DENIED)?
        .join("PrivateReader");
    let mut context = wry::WebContext::new(Some(dir));
    let address = window.clone();
    let result = WebViewBuilder::new_with_web_context(&mut context)
        .with_url(url)
        .with_devtools(false)
        .with_incognito(true)
        .with_permission_handler(|_| wry::PermissionResponse::Deny)
        .with_download_started_handler(|_, _| false)
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_navigation_handler(move |raw| {
            if !allowed_browser_site(&raw) {
                return false;
            }
            if let Ok(site) = url::Url::parse(&raw) {
                let _ = address.set_title(&format!(
                    "Jarvis · {} · 仅导入指定对话 · 关闭即取消",
                    site.host_str().unwrap_or("")
                ));
            }
            true
        })
        .build(&window);
    let Ok(web) = result else {
        let _ = window.destroy();
        return Err(DENIED.into());
    };
    if !active(key) {
        let _ = window.destroy();
        return Err(DENIED.into());
    }
    READER.with(|s| *s.borrow_mut() = Some((key.to_owned(), web)));
    let handle = app.clone();
    let tag = key.to_owned();
    window.on_window_event(move |event| {
        if matches!(
            event,
            WindowEvent::Destroyed | WindowEvent::CloseRequested { .. }
        ) {
            cancel(&handle, &tag);
        }
    });
    Ok(())
}

// Each native operation is compiled in here. There is no API taking a
// caller's script, method, selector or data outside this module.
async fn operation(
    app: &AppHandle,
    key: &str,
    url: &str,
    method: &'static str,
    params: Value,
) -> Option<Value> {
    let (tx, rx) = oneshot::channel();
    let key = key.to_owned();
    let url = url.to_owned();
    app.run_on_main_thread(move || {
        if !active(&key) {
            return;
        }
        READER.with(|slot| {
            let view = slot.borrow();
            let Some((tag, web)) = view.as_ref() else {
                return;
            };
            if *tag != key {
                return;
            }
            let Ok(raw) = web.url() else {
                return;
            };
            let Ok(mut address) = url::Url::parse(&raw) else {
                return;
            };
            address.set_query(None);
            address.set_fragment(None);
            if method == "location" {
                let _ = tx.send(json!(address.as_str()).to_string());
                return;
            }
            if method == "return" {
                if address.as_str() == "https://chatgpt.com/" {
                    let _ = web.load_url(&url);
                }
                return;
            }
            if address.as_str().trim_end_matches('/') != url {
                return;
            }
            let callback = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                move |status, data| {
                    if status.is_ok() && data.len() <= MAX_BYTES + 4096 {
                        let _ = tx.send(data);
                    }
                    Ok(())
                },
            ));
            unsafe {
                let _ = web.webview().CallDevToolsProtocolMethod(
                    &HSTRING::from(method),
                    &HSTRING::from(params.to_string()),
                    &callback,
                );
            }
        });
    })
    .ok()?;
    let value = tokio::time::timeout(Duration::from_secs(6), rx)
        .await
        .ok()?
        .ok()?;
    serde_json::from_str(&value).ok()
}

async fn snapshot(app: &AppHandle, key: &str, url: &str, rect: &Value) -> Option<String> {
    let n = |name: &str| rect.get(name)?.as_f64();
    let (x, y, w, h) = (n("x")?, n("y")?, n("w")?, n("h")?);
    if x < 0.
        || y < 0.
        || !(8.0..=4096.).contains(&w)
        || !(8.0..=4096.).contains(&h)
        || x + w > 8192.
        || y + h > 8192.
    {
        return None;
    }
    // Only the visible, unobstructed image rectangle selected inside the
    // isolated world is captured. Never request a remote or signed file URL.
    let result = operation(
        app,
        key,
        url,
        "Page.captureScreenshot",
        json!({
            "format":"jpeg","quality":83,"captureBeyondViewport":false,
            "clip":{"x":x,"y":y,"width":w,"height":h,"scale":(1440.0/w.max(h)).min(1.0)}
        }),
    )
    .await?;
    let data = result["data"].as_str()?;
    if !data.starts_with("/9j/") || data.len() > 7 * 1024 * 1024 {
        return None;
    }
    Some(data.to_string())
}

async fn collect(
    app: &AppHandle,
    window: &WebviewWindow,
    route: &url::Url,
    key: &str,
    url: &str,
) -> Result<String, &'static str> {
    let id = url
        .rsplit('/')
        .next()
        .ok_or("unavailable")?
        .to_ascii_lowercase();
    let program = format!(
        "(()=>{{\n{}\nreturn globalThis.captureChat('{}');}})()",
        include_str!("../../src/lib/chat-import/capture.js"),
        id
    );
    let mut images = serde_json::Map::new();
    let mut size = 0;
    let mut frame = String::new();
    let mut world = None;
    let mut returned = 0;
    let mut failures = 0;
    while active(key) {
        tokio::time::sleep(Duration::from_millis(185)).await;
        if here(app, window).as_ref() != Some(route) {
            return Err("cancelled");
        }
        let Some(location) = operation(app, key, url, "location", json!({})).await else {
            continue;
        };
        let location = location.as_str().unwrap_or_default();
        if location.trim_end_matches('/') != url {
            world = None;
            if location == "https://chatgpt.com/" && returned < 3 {
                tokio::time::sleep(Duration::from_millis(1200)).await;
                returned += 1;
                operation(app, key, url, "return", json!({})).await;
            }
            continue;
        }
        if world.is_none() {
            let Some(tree) = operation(app, key, url, "Page.getFrameTree", json!({})).await else {
                continue;
            };
            let Some(top) = tree.pointer("/frameTree/frame/id").and_then(Value::as_str) else {
                continue;
            };
            if frame != top {
                images.clear();
                size = 0;
                frame = top.into();
            }
            let Some(created) = operation(
                app,
                key,
                url,
                "Page.createIsolatedWorld",
                json!({
                    "frameId":top,"worldName":"JarvisConversation"
                }),
            )
            .await
            else {
                continue;
            };
            world = created["executionContextId"].as_i64();
        }
        let Some(context) = world else {
            continue;
        };
        let response = operation(
            app,
            key,
            url,
            "Runtime.evaluate",
            json!({
                "contextId":context,"expression":program,"returnByValue":true,"silent":true
            }),
        )
        .await;
        let Some(mut packet) =
            response.and_then(|mut r| r.pointer_mut("/result/value").map(Value::take))
        else {
            world = None;
            failures += 1;
            if failures > 12 {
                return Err("incomplete");
            }
            continue;
        };
        failures = 0;
        match packet["phase"].as_str() {
            Some("finish") => {
                packet["images"] = Value::Object(images);
                let output = packet.to_string();
                if output.len() > MAX_BYTES {
                    return Err("large");
                }
                return Ok(output);
            }
            Some("progress") if size < 7 * 1024 * 1024 => {
                if let Some(rect) = packet.pointer("/pictures/0") {
                    if let Some(name) = rect["id"].as_str().filter(|s| s.len() < 128) {
                        if let Some(data) = snapshot(app, key, url, rect).await {
                            if size + data.len() <= 7 * 1024 * 1024 {
                                size += data.len();
                                images.insert(name.to_owned(), Value::String(data));
                            }
                        }
                    }
                }
            }
            Some("incomplete") => return Err("incomplete"),
            Some("large") => return Err("large"),
            _ => {}
        }
    }
    Err("cancelled")
}

pub(crate) async fn conversation(
    app: AppHandle,
    window: WebviewWindow,
    url: String,
    request: String,
    cancelled: bool,
) -> Result<Response, String> {
    if !private_url(&url) || !share_id(&request) {
        return Err(DENIED.into());
    }
    let key = format!("{}:{}", window.label(), request);
    if cancelled {
        cancel(&app, &key);
        return Ok(Response::new("null".to_owned()));
    }
    let route = here(&app, &window).ok_or(DENIED)?;
    if !window.is_focused().unwrap_or(false) {
        return Err(DENIED.into());
    }
    {
        let mut current = ACTIVE.lock().map_err(|_| DENIED)?;
        let mut history = RECENT.lock().map_err(|_| DENIED)?;
        history.retain(|t| t.elapsed() < Duration::from_secs(60));
        if current.is_some() || history.len() >= 12 {
            return Err(DENIED.into());
        }
        history.push(Instant::now());
        *current = Some(key.clone());
    }
    let reader = app.clone();
    let id = key.clone();
    let link = url.clone();
    let (tx, rx) = oneshot::channel();
    let open = app.run_on_main_thread(move || {
        let _ = tx.send(start(&reader, &id, &link));
    });
    let result = if open.is_err()
        || !matches!(
            tokio::time::timeout(Duration::from_secs(22), rx).await,
            Ok(Ok(Ok(())))
        ) {
        Err("unavailable")
    } else {
        tokio::time::timeout(
            Duration::from_secs(600),
            collect(&app, &window, &route, &key, &url),
        )
        .await
        .unwrap_or(Err("unavailable"))
    };
    let authorized = active(&key);
    cancel(&app, &key);
    if !authorized || here(&app, &window).as_ref() != Some(&route) {
        return Ok(Response::new(json!({"issue":"cancelled"}).to_string()));
    }
    let value = match result {
        Ok(text) => Value::String(text),
        Err(issue) => json!({"issue":issue}),
    };
    Ok(Response::new(value.to_string()))
}
