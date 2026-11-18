//! Backing up the whole library to one file and merging a backup back in.

use std::path::PathBuf;

use tauri::ipc::Channel;

use super::{AppStateRef, blocking};
use crate::backup::{self, BackupProgress, BackupReport, RestoreSummary};
use crate::error::AppResult;

/// Writes every PDF, category and annotation to `dest` (a `.pdfshelf-backup` file).
#[tauri::command]
#[specta::specta]
pub async fn create_backup(
    state: AppStateRef<'_>,
    dest: String,
    on_progress: Channel<BackupProgress>,
) -> AppResult<BackupReport> {
    blocking(&state, move |s| {
        let mut dest = PathBuf::from(dest);
        if dest
            .extension()
            .is_none_or(|e| !e.eq_ignore_ascii_case(backup::EXTENSION))
        {
            let mut name = dest.file_name().unwrap_or_default().to_os_string();
            name.push(format!(".{}", backup::EXTENSION));
            dest.set_file_name(name);
        }
        // Take the snapshot, then release the reader so listing/thumbnails keep working
        // while the files are copied.
        let snapshot = backup::snapshot(&s.read_db())?;
        backup::write_backup(&s.paths, snapshot, &dest, &mut |p| {
            let _ = on_progress.send(p);
        })
    })
    .await
}

/// Merges a backup into the library: adds missing PDFs, categories and annotations.
/// Nothing already in the library is changed or removed.
#[tauri::command]
#[specta::specta]
pub async fn restore_backup(
    state: AppStateRef<'_>,
    src: String,
    on_progress: Channel<BackupProgress>,
) -> AppResult<RestoreSummary> {
    blocking(&state, move |s| {
        backup::restore_backup(|| s.db(), &s.paths, &s.pdf, &PathBuf::from(src), &mut |p| {
            let _ = on_progress.send(p);
        })
    })
    .await
}
