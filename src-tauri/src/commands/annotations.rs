use super::{AppStateRef, blocking};
use crate::db::annotations::{self, Annotation};
use crate::error::AppResult;

#[tauri::command]
#[specta::specta]
pub async fn list_annotations(
    state: AppStateRef<'_>,
    document_id: String,
) -> AppResult<Vec<Annotation>> {
    blocking(&state, move |s| {
        annotations::list_for_document(&s.read_db(), &document_id)
    })
    .await
}

/// Autosave entry point: applies a batch of upserts and deletes for one document.
#[tauri::command]
#[specta::specta]
pub async fn save_annotations(
    state: AppStateRef<'_>,
    document_id: String,
    upserts: Vec<Annotation>,
    deletes: Vec<String>,
) -> AppResult<()> {
    blocking(&state, move |s| {
        let mut db = s.db();
        if !upserts.is_empty() {
            annotations::upsert(&mut db, &document_id, &upserts)?;
        }
        if !deletes.is_empty() {
            annotations::delete(&mut db, &document_id, &deletes)?;
        }
        Ok(())
    })
    .await
}
