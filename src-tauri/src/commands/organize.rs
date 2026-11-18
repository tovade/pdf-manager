//! Page organizer: reorder, rotate and delete pages, or merge PDFs, into a new document.

use serde::Serialize;
use specta::Type;

use super::{AppStateRef, blocking};
use crate::db::documents::Document;
use crate::error::AppResult;
use crate::organize::{self, ComposeRequest, NotDeleted};

#[derive(Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ComposeResult {
    pub document: Document,
    /// An identical PDF was already in the library, so nothing new was created.
    pub already_existed: bool,
    pub deleted_ids: Vec<String>,
    pub not_deleted: Vec<NotDeleted>,
}

/// Saves the given pages (from one or more documents) as a new library document.
/// The source documents are only removed if `deleteSources` is set.
#[tauri::command]
#[specta::specta]
pub async fn compose_document(
    state: AppStateRef<'_>,
    request: ComposeRequest,
) -> AppResult<ComposeResult> {
    blocking(&state, move |s| {
        let out = organize::compose_document(|| s.db(), &s.paths, &s.pdf, request)?;
        Ok(ComposeResult {
            document: out.document.into_dto(&s.paths),
            already_existed: out.already_existed,
            deleted_ids: out.deleted_ids,
            not_deleted: out.not_deleted,
        })
    })
    .await
}
