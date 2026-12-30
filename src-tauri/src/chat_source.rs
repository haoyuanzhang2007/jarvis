//! Shared trust boundary for the two dedicated conversation readers.
use tauri::{AppHandle, WebviewWindow};

pub(super) fn share_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(&c),
        })
}

pub(super) fn here(app: &AppHandle, window: &WebviewWindow) -> Option<url::Url> {
    if window.label() != "main" && !window.label().starts_with("latent-page-") {
        return None;
    }
    let mut url = window.url().ok()?;
    let active = crate::navigation::active_origin(app);
    crate::agent_files::workspace_at(&url, active.as_ref(), crate::hot_dev(app))?;
    url.set_fragment(None);
    Some(url)
}

pub(super) fn private_url(url: &str) -> bool {
    if url.len() > 2048 {
        return false;
    }
    let Some(path) = url.strip_prefix("https://chatgpt.com/") else {
        return false;
    };
    let mut pieces = path.split('/');
    let mut section = pieces.next();
    if section == Some("g") {
        let Some(slug) = pieces.next().and_then(|s| s.strip_prefix("g-")) else {
            return false;
        };
        if slug.is_empty()
            || !slug
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        {
            return false;
        }
        section = pieces.next();
    }
    section == Some("c")
        && pieces
            .next()
            .is_some_and(|s| share_id(&s.to_ascii_lowercase()))
        && pieces.next().is_none()
}

#[cfg(any(windows, test))]
pub(super) fn allowed_browser_site(raw: &str) -> bool {
    let Ok(url) = url::Url::parse(raw) else {
        return false;
    };
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && matches!(
            url.host_str(),
            Some(
                "chatgpt.com"
                    | "auth.openai.com"
                    | "auth0.openai.com"
                    | "auth.chatgpt.com"
                    | "accounts.google.com"
                    | "appleid.apple.com"
                    | "account.apple.com"
                    | "login.microsoftonline.com"
                    | "login.live.com"
            )
        )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn navigation_is_separate_from_the_conversation_to_import() {
        assert!(allowed_browser_site("https://auth.openai.com/"));
        assert!(!private_url("https://auth.openai.com/"));
        let id = "a1234567-89ab-cdef-0123-123456789abc";
        assert!(private_url(&format!("https://chatgpt.com/c/{id}")));
        for value in [
            "http://chatgpt.com",
            "https://auth.openai.com.other.net/",
            "https://user@chatgpt.com/",
            "https://chatgpt.com:444",
            "file:///tmp",
            "http://127.0.0.1:3200",
        ] {
            assert!(!allowed_browser_site(value));
        }
    }
}
