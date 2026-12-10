//! "Make searchable (OCR)": adds a searchable copy of a scanned PDF to the library.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use specta::Type;
use tauri::ipc::Channel;

use super::{AppStateRef, blocking};
use crate::db::annotations::{self, RawAnnotation};
use crate::db::documents::{self, Document};
use crate::db::forms::{self, RawFormValue};
use crate::db::{new_id, now_ms};
use crate::error::{AppError, AppResult};
use crate::searchable;
use crate::storage::{self, ImportOutcome};

/// One recognition at a time (it uses every CPU core already).
static RUNNING: Mutex<()> = Mutex::new(());
static CANCEL: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct OcrProgress {
    pub done: u32,
    pub total: u32,
}

#[derive(Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct OcrResult {
    /// The new searchable document (none if every page already had text).
    pub document: Option<Document>,
    /// An identical searchable copy was already in the library.
    pub already_existed: bool,
    pub pages_recognized: u32,
    pub pages_skipped: u32,
    pub words: u32,
}

/// Name for the searchable copy: "Scan (OCR)" (no stacked suffixes).
fn ocr_name(display_name: &str) -> String {
    let base = display_name.strip_suffix(" (OCR)").unwrap_or(display_name);
    format!("{base} (OCR)")
}

/// Recognizes the text of a scanned PDF and saves a searchable copy next to it, with the
/// original's annotations and form values. Pages that already have text are left alone
/// unless `force` is set.
#[tauri::command]
#[specta::specta]
pub async fn make_searchable(
    state: AppStateRef<'_>,
    id: String,
    force: bool,
    on_progress: Channel<OcrProgress>,
) -> AppResult<OcrResult> {
    blocking(&state, move |s| {
        let _running = RUNNING.try_lock().map_err(|_| {
            AppError::FileInUse("Text recognition is already running for another PDF.".into())
        })?;
        CANCEL.store(false, Ordering::Relaxed);
        // Unload ONNX weights when this OCR run finishes (or errors/cancels) so idle RAM
        // returns to baseline instead of staying resident for the rest of the session.
        struct UnloadOnDrop<'a>(&'a crate::ocr::Ocr);
        impl Drop for UnloadOnDrop<'_> {
            fn drop(&mut self) {
                self.0.unload();
            }
        }
        let _unload = UnloadOnDrop(&s.ocr);
        s.ocr.ensure_ready()?;

        let (row, notes, values) = {
            let db = s.read_db();
            (
                documents::get(&db, &id)?,
                annotations::list_raw_for_document(&db, &id)?,
                forms::list_raw_for_document(&db, &id)?,
            )
        };
        let source = row.source_file(&s.paths);
        if !source.is_file() {
            return Err(AppError::FileMissing(
                "The file for this PDF is missing.".into(),
            ));
        }

        let tmp = s.paths.tmp.join(format!("{}.pdf", new_id()));
        let result = (|| -> AppResult<(searchable::OcrStats, Option<ImportOutcome>)> {
            let stats = searchable::make_searchable(
                &s.pdf,
                &s.ocr,
                &source,
                &tmp,
                force,
                &CANCEL,
                &mut |done, total| {
                    let _ = on_progress.send(OcrProgress { done, total });
                },
            )?;
            if stats.pages_recognized == 0 {
                return Ok((stats, None));
            }
            let outcome = storage::import_staged_file(
                &s.db(),
                &s.paths,
                &s.pdf,
                &tmp,
                row.category_id.as_deref(),
                Some(&ocr_name(&row.display_name)),
                Some(&row.id),
                None,
            )?;
            Ok((stats, Some(outcome)))
        })();
        let _ = std::fs::remove_file(&tmp);
        let (stats, outcome) = result?;

        let (document, already_existed) = match outcome {
            None => (None, false),
            Some(ImportOutcome::Duplicate(doc)) => (Some(doc), true),
            Some(ImportOutcome::Imported(doc)) => {
                // Pages are unchanged, so annotations and form values carry over as they are.
                let db = s.db();
                let tx = db.unchecked_transaction()?;
                let now = now_ms();
                for a in notes {
                    annotations::insert_raw_if_absent(
                        &tx,
                        &RawAnnotation {
                            id: new_id(),
                            document_id: doc.id.clone(),
                            created_at: now,
                            updated_at: now,
                            ..a
                        },
                    )?;
                }
                for v in values {
                    forms::insert_raw_if_absent(
                        &tx,
                        &RawFormValue {
                            document_id: doc.id.clone(),
                            ..v
                        },
                    )?;
                }
                tx.commit()?;
                (Some(doc), false)
            }
        };
        Ok(OcrResult {
            document: document.map(|d| d.into_dto(&s.paths)),
            already_existed,
            pages_recognized: stats.pages_recognized,
            pages_skipped: stats.pages_skipped,
            words: stats.words,
        })
    })
    .await
}

/// Stops a running recognition after the current page.
#[tauri::command]
#[specta::specta]
pub async fn cancel_ocr() -> AppResult<()> {
    CANCEL.store(true, Ordering::Relaxed);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::ocr_name;

    #[test]
    fn names_dont_stack_suffixes() {
        assert_eq!(ocr_name("Scan"), "Scan (OCR)");
        assert_eq!(ocr_name("Scan (OCR)"), "Scan (OCR)");
    }
}
