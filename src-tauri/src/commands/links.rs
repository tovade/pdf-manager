//! Links inside PDFs. pdf.js finds them; opening a web/mail link hands it to the system's
//! default app (the webview itself never navigates).

use crate::error::{AppError, AppResult};

/// Schemes a PDF link may open. Anything else (`file:`, `javascript:`, custom app schemes, …)
/// is refused so a document can't launch local programs.
const ALLOWED_SCHEMES: [&str; 3] = ["http", "https", "mailto"];

/// The URL, trimmed, if it is safe to hand to the system.
fn checked_url(url: &str) -> AppResult<&str> {
    let url = url.trim();
    let invalid = || AppError::Io("This link can't be opened.".into());
    if url.is_empty()
        || url.len() > 8192
        || url.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(invalid());
    }
    let (scheme, rest) = url.split_once(':').ok_or_else(invalid)?;
    let scheme = scheme.to_ascii_lowercase();
    if !ALLOWED_SCHEMES.contains(&scheme.as_str()) {
        return Err(AppError::Io(format!(
            "Links of type \"{scheme}:\" aren't opened, for safety."
        )));
    }
    let web = scheme != "mailto";
    let host_part = rest.strip_prefix("//");
    if web && host_part.is_none_or(|h| h.is_empty() || h.starts_with('/')) {
        return Err(invalid());
    }
    if !web && rest.is_empty() {
        return Err(invalid());
    }
    Ok(url)
}

/// Opens a link from a PDF (http, https or mailto) in the system's default app.
#[tauri::command]
#[specta::specta]
pub async fn open_url(url: String) -> AppResult<()> {
    let url = checked_url(&url)?.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        tauri_plugin_opener::open_url(&url, None::<&str>)
            .map_err(|e| AppError::Io(format!("Couldn't open the link ({e})")))
    })
    .await
    .map_err(|e| AppError::Internal(format!("background task failed: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::checked_url;

    #[test]
    fn accepts_web_and_mail_links() {
        assert_eq!(
            checked_url(" https://example.com/a?b=1 ").ok(),
            Some("https://example.com/a?b=1")
        );
        assert!(checked_url("HTTP://example.com").is_ok());
        assert!(checked_url("mailto:someone@example.com").is_ok());
    }

    #[test]
    fn refuses_other_schemes_and_malformed_links() {
        for url in [
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "ms-settings:privacy",
            "C:\\Windows\\notepad.exe",
            "https:///nohost",
            "https:example.com",
            "https://exa mple.com",
            "https://example.com/a\nb",
            "mailto:",
            "",
        ] {
            assert!(checked_url(url).is_err(), "{url} should be refused");
        }
    }
}
