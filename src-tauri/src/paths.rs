use std::path::{Path, PathBuf};

use crate::error::AppResult;

/// On-disk layout inside the app data directory.
#[derive(Debug, Clone)]
pub struct Paths {
    pub root: PathBuf,
    /// The user's PDFs, named `<display name>.pdf` (flat).
    pub library: PathBuf,
    /// Cached JPEG thumbnails, keyed by content hash so renames don't invalidate them.
    pub thumbs: PathBuf,
    /// Staging area for in-progress copies/exports (same volume, so renames are atomic).
    pub tmp: PathBuf,
}

impl Paths {
    pub fn new(root: impl AsRef<Path>) -> AppResult<Self> {
        let root = root.as_ref().to_path_buf();
        let paths = Self {
            library: root.join("library"),
            thumbs: root.join("thumbs"),
            tmp: root.join("tmp"),
            root,
        };
        for dir in [&paths.root, &paths.library, &paths.thumbs, &paths.tmp] {
            std::fs::create_dir_all(dir)?;
        }
        Ok(paths)
    }

    pub fn db_file(&self) -> PathBuf {
        self.root.join("pdfshelf.sqlite3")
    }

    pub fn document_file(&self, file_name: &str) -> PathBuf {
        self.library.join(file_name)
    }

    /// Remove leftovers from interrupted imports/exports.
    pub fn clean_tmp(&self) {
        if let Ok(entries) = std::fs::read_dir(&self.tmp) {
            for entry in entries.flatten() {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}
