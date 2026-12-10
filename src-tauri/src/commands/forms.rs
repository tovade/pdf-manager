//! Form field values entered in the viewer.

use super::{AppStateRef, blocking};
use crate::db::documents;
use crate::db::forms::{self, FormFieldValue};
use crate::error::{AppError, AppResult};

#[tauri::command]
#[specta::specta]
pub async fn list_form_values(
    state: AppStateRef<'_>,
    document_id: String,
) -> AppResult<Vec<FormFieldValue>> {
    blocking(&state, move |s| forms::list(&s.read_db(), &document_id)).await
}

/// Replaces the document's saved form values (fields not listed are reset to the PDF's own
/// values).
#[tauri::command]
#[specta::specta]
pub async fn save_form_values(
    state: AppStateRef<'_>,
    document_id: String,
    values: Vec<FormFieldValue>,
) -> AppResult<()> {
    blocking(&state, move |s| {
        let db = s.db();
        if !documents::exists(&db, &document_id)? {
            return Err(AppError::NotFound("Document not found".into()));
        }
        forms::replace_all(&db, &document_id, &values)
    })
    .await
}
