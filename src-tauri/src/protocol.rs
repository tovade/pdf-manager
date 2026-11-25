//! `thumb://` URI scheme: lazily renders and caches page thumbnails.
//!
//! URL shape (built by `convertFileSrc(docId, "thumb")` on the frontend):
//!   `thumb://localhost/<docId>?page=<n>&w=<px>` (macOS/Linux)
//!   `http://thumb.localhost/<docId>?page=<n>&w=<px>` (Windows)
//! Cache files are keyed by content hash, so renames don't invalidate them.
//! Office documents serve the preview image embedded in the file (if any) for page 0.

use std::sync::Arc;

use percent_encoding::percent_decode_str;
use tauri::http::{Response, StatusCode, Uri, header};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

use crate::db::documents;
use crate::error::AppError;
use crate::pdf::thumbs::snap_width;
use crate::state::AppState;
use crate::storage::format::{DocumentFormat, office_thumbnail};
use crate::storage::thumbnail_path;

pub const SCHEME: &str = "thumb";

pub fn handle<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = ctx.app_handle().clone();
    let uri = request.uri().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Arc<AppState>>();
        let response = match thumbnail(&state, &uri) {
            Ok((bytes, mime)) => Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime)
                .header(header::CACHE_CONTROL, "max-age=31536000, immutable")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(bytes),
            Err(e) => {
                let status = match e {
                    AppError::NotFound(_) | AppError::FileMissing(_) => StatusCode::NOT_FOUND,
                    AppError::InvalidPdf(_) | AppError::PasswordProtected(_) => {
                        StatusCode::UNPROCESSABLE_ENTITY
                    }
                    _ => StatusCode::INTERNAL_SERVER_ERROR,
                };
                Response::builder()
                    .status(status)
                    .header(header::CONTENT_TYPE, "text/plain")
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .body(e.to_string().into_bytes())
            }
        };
        responder.respond(response.unwrap_or_else(|_| Response::new(Vec::new())));
    });
}

fn query_param(uri: &Uri, key: &str) -> Option<u32> {
    uri.query()?.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        if k == key { v.parse().ok() } else { None }
    })
}

fn thumbnail(state: &AppState, uri: &Uri) -> Result<(Vec<u8>, &'static str), AppError> {
    let raw_id = uri.path().trim_start_matches('/');
    let id = percent_decode_str(raw_id).decode_utf8_lossy().into_owned();
    let page = query_param(uri, "page").unwrap_or(0);
    let width = snap_width(query_param(uri, "w").unwrap_or(240));

    let row = documents::get(&state.read_db(), &id)?;
    let format = row.format();
    if format != DocumentFormat::Pdf {
        if page != 0 {
            return Err(AppError::NotFound("No preview for this page".into()));
        }
        return office_thumbnail(&row.source_file(&state.paths), format);
    }
    let cached = thumbnail_path(&state.paths, row.content_hash(), page, width);
    if let Ok(bytes) = std::fs::read(&cached) {
        return Ok((bytes, "image/jpeg"));
    }
    let file = row.source_file(&state.paths);
    if !file.is_file() {
        return Err(AppError::FileMissing("missing".into()));
    }
    let bytes = state.pdf.thumbnail(&file, page, width)?;
    // Write via a temp name so a concurrent reader never sees a partial file.
    let tmp = state
        .paths
        .tmp
        .join(format!("{}.thumb", crate::db::new_id()));
    if std::fs::write(&tmp, &bytes).is_ok() && std::fs::rename(&tmp, &cached).is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    Ok((bytes, "image/jpeg"))
}
