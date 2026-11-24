//! PDFs opened from outside the library ("Open with", command-line arguments, "Open PDF…").
//! They aren't imported: the file stays where it is until the user saves it to the library.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, Runtime};

use super::{AppStateRef, blocking};
use crate::db::categories;
use crate::db::documents::{self, Document};
use crate::error::{AppError, AppResult};
use crate::pdf::worker::PdfProbe;
use crate::storage;

/// Event emitted when another launch of the app (e.g. "Open with PDFShelf" while it's
/// running) passes PDFs to open. Payload: the paths.
pub const OPEN_FILES_EVENT: &str = "open-files";

/// The `.pdf` paths among launch arguments (the first one is the executable), resolved
/// against the launch's working directory.
pub fn pdf_args(args: impl IntoIterator<Item = String>, cwd: &Path) -> Vec<String> {
    args.into_iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(|a| {
            let p = PathBuf::from(&a);
            if p.is_absolute() { p } else { cwd.join(p) }
        })
        .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")) && p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

/// Lets pdf.js (through the asset protocol) read an external file.
fn allow_asset<R: Runtime>(app: &AppHandle<R>, path: &Path) -> AppResult<()> {
    app.asset_protocol_scope()
        .allow_file(path)
        .map_err(|e| AppError::Internal(format!("couldn't allow the file: {e}")))
}

/// Opens a PDF without adding it to the library. Reopening the same file returns the same
/// document (with its edits from this session).
#[tauri::command]
#[specta::specta]
pub async fn open_external(
    app: AppHandle,
    state: AppStateRef<'_>,
    path: String,
) -> AppResult<Document> {
    let doc = blocking(&state, move |s| {
        let row = storage::open_external(&s.db(), &s.pdf, Path::new(&path))?;
        Ok(row.into_dto(&s.paths))
    })
    .await?;
    allow_asset(&app, Path::new(&doc.path))?;
    Ok(doc)
}

#[tauri::command]
#[specta::specta]
pub async fn list_external_documents(
    app: AppHandle,
    state: AppStateRef<'_>,
) -> AppResult<Vec<Document>> {
    let docs: Vec<Document> = blocking(&state, |s| {
        let rows = documents::list_external(&s.read_db())?;
        Ok(rows.into_iter().map(|r| r.into_dto(&s.paths)).collect())
    })
    .await?;
    for doc in &docs {
        allow_asset(&app, Path::new(&doc.path))?;
    }
    Ok(docs)
}

/// Closes an opened PDF, discarding its edits. Library documents are left alone.
#[tauri::command]
#[specta::specta]
pub async fn close_external(state: AppStateRef<'_>, id: String) -> AppResult<()> {
    blocking(&state, move |s| {
        let db = s.db();
        let row = match documents::get(&db, &id) {
            Ok(row) => row,
            Err(AppError::NotFound(_)) => return Ok(()),
            Err(e) => return Err(e),
        };
        if !row.is_external() {
            return Ok(());
        }
        s.pdf.release();
        documents::delete(&db, &id)
    })
    .await
}

/// Saves an opened PDF to the library with its annotations and form values (same id).
#[tauri::command]
#[specta::specta]
pub async fn save_external_to_library(
    state: AppStateRef<'_>,
    id: String,
    category_id: Option<String>,
) -> AppResult<Document> {
    blocking(&state, move |s| {
        let db = s.db();
        if let Some(cat) = &category_id
            && !categories::exists(&db, cat)?
        {
            return Err(AppError::NotFound("Category not found".into()));
        }
        let row = storage::adopt_external(&db, &s.paths, &id, category_id.as_deref())?;
        Ok(row.into_dto(&s.paths))
    })
    .await
}

/// PDFs passed on the command line when the app started (handed out once).
#[tauri::command]
#[specta::specta]
pub fn take_pending_opens(state: AppStateRef<'_>) -> Vec<String> {
    state.take_pending_opens()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pdf_args_keeps_existing_pdfs_only() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = dir.path().join("a.PDF");
        std::fs::write(&pdf, "%PDF-1.7").unwrap();
        std::fs::write(dir.path().join("b.txt"), "x").unwrap();
        let args = ["app.exe", "--flag", "a.PDF", "b.txt", "missing.pdf"].map(String::from);
        let found = pdf_args(args, dir.path());
        assert_eq!(found, vec![pdf.to_string_lossy().into_owned()]);
    }
}
