//! Typed Tauri commands. Every command does its work on a blocking thread so the UI (and the
//! async runtime) never waits on disk, SQLite or PDFium.

pub mod annotations;
pub mod backup;
pub mod categories;
pub mod documents;
pub mod export;
pub mod external;
pub mod forms;
pub mod links;
pub mod ocr;
pub mod organize;

use std::sync::Arc;

use crate::error::{AppError, AppResult};
use crate::state::AppState;

pub type AppStateRef<'a> = tauri::State<'a, Arc<AppState>>;

pub async fn blocking<T, F>(state: &Arc<AppState>, f: F) -> AppResult<T>
where
    T: Send + 'static,
    F: FnOnce(&AppState) -> AppResult<T> + Send + 'static,
{
    let state = Arc::clone(state);
    tauri::async_runtime::spawn_blocking(move || f(&state))
        .await
        .map_err(|e| AppError::Internal(format!("background task failed: {e}")))?
}
