//! Application error type. Serialized to the frontend as `{ kind, message }` so the UI can
//! branch on `kind` (e.g. show inline validation for `invalidName`/`nameConflict`).

use serde::Serialize;
use specta::Type;

#[derive(Debug, Clone, thiserror::Error, Serialize, Type)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum AppError {
    #[error("{0}")]
    Io(String),
    #[error("database error: {0}")]
    Database(String),
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    InvalidName(String),
    #[error("{0}")]
    NameConflict(String),
    #[error("{0}")]
    InvalidPdf(String),
    #[error("{0}")]
    PasswordProtected(String),
    #[error("{0}")]
    FileMissing(String),
    #[error("{0}")]
    FileInUse(String),
    #[error("PDF engine error: {0}")]
    Pdf(String),
    #[error("{0}")]
    InvalidBackup(String),
    #[error("{0}")]
    OcrUnavailable(String),
    #[error("{0}")]
    Cancelled(String),
    /// Saving an opened PDF to the library found the same content already there; the
    /// message is the existing document's id.
    #[error("This PDF is already in your library")]
    AlreadyInLibrary(String),
    #[error("{0}")]
    Internal(String),
}

pub type AppResult<T> = Result<T, AppError>;

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        // Windows reports "file in use" as a PermissionDenied/sharing violation (os error 32).
        if e.raw_os_error() == Some(32) {
            return AppError::FileInUse(
                "The file is open in another program. Close it and try again.".into(),
            );
        }
        match e.kind() {
            std::io::ErrorKind::NotFound => AppError::FileMissing(e.to_string()),
            _ => AppError::Io(e.to_string()),
        }
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        match e {
            rusqlite::Error::QueryReturnedNoRows => AppError::NotFound("Item not found".into()),
            other => AppError::Database(other.to_string()),
        }
    }
}

impl From<zip::result::ZipError> for AppError {
    fn from(e: zip::result::ZipError) -> Self {
        match e {
            zip::result::ZipError::Io(io) => io.into(),
            other => {
                AppError::InvalidBackup(format!("This isn't a readable PDFShelf backup ({other})"))
            }
        }
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::Internal(format!("invalid JSON: {e}"))
    }
}

impl From<tauri::Error> for AppError {
    fn from(e: tauri::Error) -> Self {
        AppError::Internal(e.to_string())
    }
}
