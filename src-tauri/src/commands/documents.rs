use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::ipc::Channel;

use super::{AppStateRef, blocking};
use crate::db::categories;
use crate::db::documents::{self, Document};
use crate::error::{AppError, AppResult};
use crate::storage::format::DocumentFormat;
use crate::storage::{self, ImportOutcome};

#[tauri::command]
#[specta::specta]
pub async fn list_documents(state: AppStateRef<'_>) -> AppResult<Vec<Document>> {
    blocking(&state, |s| {
        let rows = documents::list(&s.read_db())?;
        Ok(rows.into_iter().map(|r| r.into_dto(&s.paths)).collect())
    })
    .await
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    pub index: u32,
    pub total: u32,
    pub file_name: String,
}

#[derive(Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ImportDuplicate {
    pub file_name: String,
    pub existing: Document,
}

#[derive(Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ImportFailure {
    pub file_name: String,
    pub error: AppError,
}

#[derive(Debug, Default, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub imported: Vec<Document>,
    pub duplicates: Vec<ImportDuplicate>,
    pub failed: Vec<ImportFailure>,
}

/// Imports files (from the open dialog or an OS drop). Folders are ignored; unsupported,
/// corrupt and password-protected files are reported individually in `failed`.
#[tauri::command]
#[specta::specta]
pub async fn import_files(
    state: AppStateRef<'_>,
    paths: Vec<String>,
    category_id: Option<String>,
    on_progress: Channel<ImportProgress>,
) -> AppResult<ImportReport> {
    blocking(&state, move |s| {
        if let Some(cat) = &category_id
            && !categories::exists(&s.read_db(), cat)?
        {
            return Err(AppError::NotFound("Category not found".into()));
        }
        let total = paths.len() as u32;
        let mut report = ImportReport::default();
        for (i, raw) in paths.into_iter().enumerate() {
            let path = PathBuf::from(&raw);
            let file_name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or(raw);
            let _ = on_progress.send(ImportProgress {
                index: i as u32,
                total,
                file_name: file_name.clone(),
            });
            let result = storage::import_file(
                &s.db(),
                &s.paths,
                &s.pdf,
                &path,
                category_id.as_deref(),
                None,
                None,
            );
            match result {
                Ok(ImportOutcome::Imported(row)) => report.imported.push(row.into_dto(&s.paths)),
                Ok(ImportOutcome::Duplicate(row)) => report.duplicates.push(ImportDuplicate {
                    file_name,
                    existing: row.into_dto(&s.paths),
                }),
                Err(error) => report.failed.push(ImportFailure { file_name, error }),
            }
        }
        Ok(report)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn move_documents(
    state: AppStateRef<'_>,
    ids: Vec<String>,
    category_id: Option<String>,
) -> AppResult<()> {
    blocking(&state, move |s| {
        let mut db = s.db();
        if let Some(cat) = &category_id
            && !categories::exists(&db, cat)?
        {
            return Err(AppError::NotFound("Category not found".into()));
        }
        documents::set_category(&mut db, &ids, category_id.as_deref())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn rename_document(
    state: AppStateRef<'_>,
    id: String,
    name: String,
) -> AppResult<Document> {
    blocking(&state, move |s| {
        let row = storage::rename_document(&s.db(), &s.paths, &s.pdf, &id, &name)?;
        Ok(row.into_dto(&s.paths))
    })
    .await
}

#[derive(Debug, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RenameItem {
    pub id: String,
    pub name: String,
}

#[tauri::command]
#[specta::specta]
pub async fn batch_rename(
    state: AppStateRef<'_>,
    items: Vec<RenameItem>,
) -> AppResult<Vec<Document>> {
    blocking(&state, move |s| {
        let pairs: Vec<(String, String)> = items.into_iter().map(|i| (i.id, i.name)).collect();
        let rows = storage::batch_rename(&mut s.db(), &s.paths, &s.pdf, &pairs)?;
        Ok(rows.into_iter().map(|r| r.into_dto(&s.paths)).collect())
    })
    .await
}

/// Validates a display name (and checks for conflicts) without renaming anything. Returns
/// the normalized name. Used for inline validation where client rules aren't enough.
#[tauri::command]
#[specta::specta]
pub async fn check_document_name(
    state: AppStateRef<'_>,
    name: String,
    exclude_id: Option<String>,
) -> AppResult<String> {
    blocking(&state, move |s| {
        let name = storage::naming::validate_display_name(&name)?;
        let db = s.read_db();
        let format = match &exclude_id {
            Some(id) => documents::get(&db, id)?.format(),
            None => DocumentFormat::Pdf,
        };
        let file_name = storage::naming::file_name_for(&name, format);
        let key = storage::naming::name_key(&name, format);
        if documents::name_key_taken(&db, &key, exclude_id.as_deref())? {
            return Err(AppError::NameConflict(format!(
                "A document named \"{file_name}\" already exists"
            )));
        }
        Ok(name)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_documents(state: AppStateRef<'_>, ids: Vec<String>) -> AppResult<()> {
    blocking(&state, move |s| {
        let db = s.db();
        for id in &ids {
            storage::delete_document(&db, &s.paths, &s.pdf, id)?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn reveal_document(state: AppStateRef<'_>, id: String) -> AppResult<()> {
    blocking(&state, move |s| {
        let row = documents::get(&s.read_db(), &id)?;
        let path = row.source_file(&s.paths);
        if !path.is_file() {
            return Err(AppError::FileMissing(
                "The file for this document is missing.".into(),
            ));
        }
        tauri_plugin_opener::reveal_item_in_dir(&path)
            .map_err(|e| AppError::Io(format!("Couldn't open the file manager: {e}")))
    })
    .await
}

/// Opens a document's file in the app the system associates with it (Word, PowerPoint,
/// Excel, …). Used for formats the built-in viewer doesn't handle.
#[tauri::command]
#[specta::specta]
pub async fn open_document_in_app(state: AppStateRef<'_>, id: String) -> AppResult<()> {
    blocking(&state, move |s| {
        let row = documents::get(&s.read_db(), &id)?;
        let path = row.source_file(&s.paths);
        if !path.is_file() {
            return Err(AppError::FileMissing(
                "The file for this document is missing.".into(),
            ));
        }
        tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|e| {
            AppError::Io(format!(
                "Couldn't open \"{}\". Is an app for this kind of file installed? ({e})",
                row.file_name
            ))
        })
    })
    .await
}
