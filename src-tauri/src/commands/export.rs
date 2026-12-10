//! Export: write a new PDF with annotations and filled form fields flattened into the pages.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use specta::Type;

use super::{AppStateRef, blocking};
use crate::db::annotations;
use crate::db::documents::{self, Document};
use crate::db::forms::{self, FormFieldValue, FormValue, FormWidget};
use crate::db::new_id;
use crate::error::{AppError, AppResult};
use crate::pdf::form_fill::FormFill;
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
    form_widgets: Vec<FormWidget>,
) -> AppResult<()> {
    let dir = dest
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| AppError::Io("Invalid destination folder".into()))?;
    let tmp = dir.join(format!(".pdfshelf-export-{}.tmp", new_id()));
    if let Err(e) = state.pdf.export(source, &tmp, items, form_widgets) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    // The save dialog already confirmed overwriting.
    storage::place_file(&tmp, dest)
}

/// The PDF to draw annotations onto: a temp copy with the saved form values filled in by
/// PDFium (flattened unless `fillable`), or the original if it has no form. Also returns
/// the fallback drawings for what PDFium couldn't fill (and drawn signatures).
struct Prepared {
    base: PathBuf,
    tmp: Option<PathBuf>,
    drawings: Vec<FormWidget>,
}

impl Drop for Prepared {
    fn drop(&mut self) {
        if let Some(tmp) = &self.tmp {
            let _ = std::fs::remove_file(tmp);
        }
    }
}

fn fill_forms(
    state: &AppState,
    source: &Path,
    values: Vec<FormFieldValue>,
    fillable: bool,
) -> AppResult<Prepared> {
    let is_signature = |v: &FormFieldValue| matches!(v.value, FormValue::Signature { .. });
    let fills: Vec<FormFill> = values
        .iter()
        .filter(|v| !is_signature(v))
        .map(|v| FormFill {
            field_name: v.field_name.clone(),
            value: v.value.clone(),
            display: v.display.clone(),
        })
        .collect();
    let mut prepared = Prepared {
        base: source.to_path_buf(),
        tmp: None,
        drawings: Vec::new(),
    };
    let missed: HashSet<String> = if fills.is_empty() && fillable {
        HashSet::new()
    } else {
        let tmp = state.paths.tmp.join(format!("{}.pdf", new_id()));
        prepared.tmp = Some(tmp.clone());
        match state.pdf.fill_form(source, &tmp, fills, !fillable)? {
            Some(missed) => {
                prepared.base = tmp;
                missed.into_iter().collect()
            }
            // No form at all: draw every saved value the old way.
            None => values.iter().map(|v| v.field_name.clone()).collect(),
        }
    };
    prepared.drawings = values
        .into_iter()
        .filter(|v| is_signature(v) || missed.contains(&v.field_name))
        .flat_map(|v| v.widgets)
        .collect();
    Ok(prepared)
}

/// Copies `source` atomically to `dest` via a temp file next to `dest`.
fn copy_atomically(source: &Path, dest: &Path) -> AppResult<()> {
    let dir = dest
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| AppError::Io("Invalid destination folder".into()))?;
    let tmp = dir.join(format!(".pdfshelf-export-{}.tmp", new_id()));
    if let Err(e) = std::fs::copy(source, &tmp) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.into());
    }
    storage::place_file(&tmp, dest)
}

/// Exports the document with its annotations, and form values filled in. Form fields are
/// flattened into the page unless `fillable_forms` is set, in which case they stay
/// editable in the copy.
#[tauri::command]
#[specta::specta]
pub async fn export_document(
    state: AppStateRef<'_>,
    id: String,
    mode: ExportMode,
    fillable_forms: bool,
) -> AppResult<ExportResult> {
    blocking(&state, move |s| export_now(s, &id, mode, fillable_forms)).await
}

fn export_now(
    s: &AppState,
    id: &str,
    mode: ExportMode,
    fillable_forms: bool,
) -> AppResult<ExportResult> {
    let (row, items, values) = {
        let db = s.read_db();
        (
            documents::get(&db, id)?,
            annotations::list_for_document(&db, id)?,
            forms::list(&db, id)?,
        )
    };
    let original = row.source_file(&s.paths);
    if !original.is_file() {
        return Err(AppError::FileMissing(
            "The file for this PDF is missing, so it can't be exported.".into(),
        ));
    }
    let mut prepared = fill_forms(s, &original, values, fillable_forms)?;
    let source = prepared.base.clone();
    let form_widgets = std::mem::take(&mut prepared.drawings);
    let nothing_to_draw = items.is_empty() && form_widgets.is_empty();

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
                .zip(original.canonicalize().ok())
                .is_some_and(|(a, b)| a == b)
            {
                return Err(AppError::Io(
                    "Choose a different file: the original can't be overwritten.".into(),
                ));
            }
            if nothing_to_draw {
                copy_atomically(&source, &dest)?;
            } else {
                export_atomically(s, &source, &dest, items, form_widgets)?;
            }
            Ok(ExportResult {
                path: dest.to_string_lossy().into_owned(),
                document: None,
                already_existed: false,
            })
        }
        ExportMode::NewVersion => {
            // `fill_form` only writes its temp file when the PDF has a form (then it becomes
            // the base); `tmp` is set either way, so check `base`, not just `tmp`.
            let filled = prepared.tmp.as_deref() == Some(prepared.base.as_path());
            let staged = if nothing_to_draw && filled {
                // The filled PDF is already the finished version.
                prepared.tmp.take().expect("filled implies a temp file")
            } else {
                // Saved through PDFium (even with nothing to draw), so the version is a new
                // file rather than a byte copy that would dedupe to the original.
                let tmp = s.paths.tmp.join(format!("{}.pdf", new_id()));
                if let Err(e) = s.pdf.export(&source, &tmp, items, form_widgets) {
                    let _ = std::fs::remove_file(&tmp);
                    return Err(e);
                }
                tmp
            };
            let outcome = storage::import_staged_file(
                &s.db(),
                &s.paths,
                &s.pdf,
                &staged,
                row.category_id.as_deref(),
                Some(&version_name(&row.display_name)),
                Some(&row.id),
                None,
            );
            let _ = std::fs::remove_file(&staged);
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::ocr::Ocr;
    use crate::paths::Paths;
    use crate::pdf::test_pdf::minimal_pdf;
    use crate::pdf::worker::PdfWorker;

    #[test]
    fn version_names_dont_stack_suffixes() {
        assert_eq!(version_name("Report"), "Report (annotated)");
        assert_eq!(version_name("Report (annotated)"), "Report (annotated)");
    }

    /// A library with one plain PDF (no form, no annotations), on the real PDFium.
    fn plain_library() -> (tempfile::TempDir, AppState, String) {
        let dir = tempfile::tempdir().unwrap();
        let paths = Paths::new(dir.path().join("data")).unwrap();
        let writer = db::open(&paths.db_file()).unwrap();
        let reader = db::open_readonly(&paths.db_file()).unwrap();
        let src = dir.path().join("Plain.pdf");
        std::fs::write(&src, minimal_pdf(2, "Plain")).unwrap();
        let state = AppState::new(
            writer,
            reader,
            paths,
            PdfWorker::shared(),
            Ocr::new(dir.path().join("no-models")),
        );
        let id = match storage::import_file(
            &state.db(),
            &state.paths,
            &state.pdf,
            &src,
            None,
            None,
            None,
        )
        .unwrap()
        {
            ImportOutcome::Imported(row) => row.id,
            ImportOutcome::Duplicate(_) => unreachable!("fresh library"),
        };
        (dir, state, id)
    }

    #[test]
    fn new_version_of_a_plain_pdf_is_a_new_document() {
        for fillable in [false, true] {
            let (_dir, state, id) = plain_library();
            let result = export_now(&state, &id, ExportMode::NewVersion, fillable).unwrap();
            let doc = result.document.expect("new version document");
            assert!(!result.already_existed, "fillable={fillable}");
            assert_ne!(doc.id, id);
            assert!(Path::new(&result.path).is_file());
            assert_eq!(fs_count(&state.paths.tmp), 0, "temp files left behind");
        }
    }

    #[test]
    fn copy_of_a_plain_pdf_is_byte_identical() {
        let (dir, state, id) = plain_library();
        let dest = dir.path().join("out.pdf");
        export_now(
            &state,
            &id,
            ExportMode::Copy {
                dest: dest.to_string_lossy().into_owned(),
            },
            false,
        )
        .unwrap();
        let original = documents::get(&state.read_db(), &id).unwrap();
        assert_eq!(
            std::fs::read(&dest).unwrap(),
            std::fs::read(original.source_file(&state.paths)).unwrap()
        );
    }

    fn fs_count(dir: &Path) -> usize {
        std::fs::read_dir(dir).map(|d| d.count()).unwrap_or(0)
    }
}
