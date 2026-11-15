//! Export: write a new PDF with annotations flattened into the pages.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use specta::Type;

use super::{AppStateRef, blocking};
use crate::db::annotations;
use crate::db::documents::{self, Document};
use crate::db::new_id;
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use crate::storage::{self, ImportOutcome};

#[derive(Debug, Clone, Deserialize, Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ExportMode {
    /// Write to a path chosen by the user (outside the library).
    Copy { dest: String },
    /// Add the result to the library as a new document next to the original.
    NewVersion,
}

#[derive(Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    /// Where the exported file was written.
    pub path: String,
    /// The new library document (for `NewVersion`).
    pub document: Option<Document>,
    /// True if an identical version was already in the library.
    pub already_existed: bool,
}

/// Name for a new version: "Report (annotated)", then "(annotated 2)", … if taken.
fn version_name(display_name: &str) -> String {
    let base = display_name
        .strip_suffix(" (annotated)")
        .unwrap_or(display_name);
    format!("{base} (annotated)")
}

/// Exports to a temp file next to `dest` and renames it into place, so a failed export
/// never leaves a truncated file at `dest`.
fn export_atomically(
    state: &AppState,
    source: &Path,
    dest: &Path,
    items: Vec<annotations::Annotation>,
) -> AppResult<()> {
    let dir = dest
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| AppError::Io("Invalid destination folder".into()))?;
    let tmp = dir.join(format!(".pdfshelf-export-{}.tmp", new_id()));
    if let Err(e) = state.pdf.export(source, &tmp, items) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    // On Windows, rename fails if the destination exists (the save dialog already confirmed
    // overwriting), so remove it first.
    if dest.exists() {
        std::fs::remove_file(dest)?;
    }
    if let Err(e) = std::fs::rename(&tmp, dest) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn export_document(
    state: AppStateRef<'_>,
    id: String,
    mode: ExportMode,
) -> AppResult<ExportResult> {
    blocking(&state, move |s| {
        let (row, items) = {
            let db = s.read_db();
            (
                documents::get(&db, &id)?,
                annotations::list_for_document(&db, &id)?,
            )
        };
        let source = s.paths.document_file(&row.file_name);
        if !source.is_file() {
            return Err(AppError::FileMissing(
                "The file for this PDF is missing, so it can't be exported.".into(),
            ));
        }

        match mode {
            ExportMode::Copy { dest } => {
                let mut dest = PathBuf::from(dest);
                if dest
                    .extension()
                    .is_none_or(|e| !e.eq_ignore_ascii_case("pdf"))
                {
                    dest.set_extension("pdf");
                }
                if dest
                    .canonicalize()
                    .ok()
                    .zip(source.canonicalize().ok())
                    .is_some_and(|(a, b)| a == b)
                {
                    return Err(AppError::Io(
                        "Choose a different file: the original can't be overwritten.".into(),
                    ));
                }
                export_atomically(s, &source, &dest, items)?;
                Ok(ExportResult {
                    path: dest.to_string_lossy().into_owned(),
                    document: None,
                    already_existed: false,
                })
            }
            ExportMode::NewVersion => {
                let tmp = s.paths.tmp.join(format!("{}.pdf", new_id()));
                if let Err(e) = s.pdf.export(&source, &tmp, items) {
                    let _ = std::fs::remove_file(&tmp);
                    return Err(e);
                }
                let outcome = storage::import_file(
                    &s.db(),
                    &s.paths,
                    &s.pdf,
                    &tmp,
                    row.category_id.as_deref(),
                    Some(&version_name(&row.display_name)),
                    Some(&row.id),
                );
                let _ = std::fs::remove_file(&tmp);
                let (doc, already_existed) = match outcome? {
                    ImportOutcome::Imported(r) => (r, false),
                    ImportOutcome::Duplicate(r) => (r, true),
                };
                let dto = doc.into_dto(&s.paths);
                Ok(ExportResult {
                    path: dto.path.clone(),
                    document: Some(dto),
                    already_existed,
                })
            }
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::version_name;

    #[test]
    fn version_names_dont_stack_suffixes() {
        assert_eq!(version_name("Report"), "Report (annotated)");
        assert_eq!(version_name("Report (annotated)"), "Report (annotated)");
    }
}
