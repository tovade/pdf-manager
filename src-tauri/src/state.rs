use std::sync::{Mutex, MutexGuard};

use rusqlite::Connection;

use crate::ocr::Ocr;
use crate::paths::Paths;
use crate::pdf::worker::PdfWorker;

pub struct AppState {
    /// Connection for writes (and reads inside write flows).
    writer: Mutex<Connection>,
    /// Separate connection for reads (WAL lets it run while a long import holds the writer),
    /// used by listing and the thumbnail protocol.
    reader: Mutex<Connection>,
    pub paths: Paths,
    pub pdf: PdfWorker,
    /// Text recognition engine (models load on first use).
    pub ocr: Ocr,
    /// PDFs passed on the command line at startup, until the frontend takes them.
    pending_opens: Mutex<Vec<String>>,
}

fn lock(m: &Mutex<Connection>) -> MutexGuard<'_, Connection> {
    // A panic while holding the lock can't leave SQLite in a bad state; keep going.
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl AppState {
    pub fn new(
        writer: Connection,
        reader: Connection,
        paths: Paths,
        pdf: PdfWorker,
        ocr: Ocr,
    ) -> Self {
        Self {
            writer: Mutex::new(writer),
            reader: Mutex::new(reader),
            paths,
            pdf,
            ocr,
            pending_opens: Mutex::default(),
        }
    }

    pub fn set_pending_opens(&self, paths: Vec<String>) {
        *self.pending_opens.lock().unwrap_or_else(|p| p.into_inner()) = paths;
    }

    pub fn take_pending_opens(&self) -> Vec<String> {
        std::mem::take(&mut *self.pending_opens.lock().unwrap_or_else(|p| p.into_inner()))
    }

    pub fn db(&self) -> MutexGuard<'_, Connection> {
        lock(&self.writer)
    }

    pub fn read_db(&self) -> MutexGuard<'_, Connection> {
        lock(&self.reader)
    }
}
