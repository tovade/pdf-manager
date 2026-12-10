use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};

use rusqlite::Connection;

use crate::error::AppResult;
use crate::ocr::Ocr;
use crate::paths::Paths;
use crate::pdf::worker::PdfWorker;

pub type ThumbKey = (String, u32, u32);
pub type ThumbSlot = Arc<(Mutex<Option<AppResult<(Vec<u8>, &'static str)>>>, Condvar)>;

pub struct AppState {
    /// Connection for writes (and reads inside write flows).
    writer: Mutex<Connection>,
    /// Separate connection for reads (WAL lets it run while a long import holds the writer),
    /// used by listing and the thumbnail protocol.
    reader: Mutex<Connection>,
    pub paths: Paths,
    pub pdf: PdfWorker,
    /// Text recognition engine (models load on first use and unload when idle).
    pub ocr: Ocr,
    /// PDFs passed on the command line at startup, until the frontend takes them.
    pending_opens: Mutex<Vec<String>>,
    /// Deduplicates concurrent uncached thumbnail renders for the same `(hash, page, width)`.
    inflight_thumbs: Mutex<HashMap<ThumbKey, ThumbSlot>>,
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
            inflight_thumbs: Mutex::default(),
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

    /// Runs `produce` once for `key`, sharing the result with any concurrent callers for the
    /// same key so duplicate thumbnail requests don't render the same page multiple times.
    pub fn dedupe_thumb(
        &self,
        key: ThumbKey,
        produce: impl FnOnce() -> AppResult<(Vec<u8>, &'static str)>,
    ) -> AppResult<(Vec<u8>, &'static str)> {
        let (slot, is_leader) = {
            let mut map = self
                .inflight_thumbs
                .lock()
                .unwrap_or_else(|p| p.into_inner());
            if let Some(existing) = map.get(&key) {
                (Arc::clone(existing), false)
            } else {
                let slot = Arc::new((Mutex::new(None), Condvar::new()));
                map.insert(key.clone(), Arc::clone(&slot));
                (slot, true)
            }
        };

        if !is_leader {
            let (lock, cvar) = &*slot;
            let mut guard = lock.lock().unwrap_or_else(|p| p.into_inner());
            while guard.is_none() {
                guard = cvar.wait(guard).unwrap_or_else(|p| p.into_inner());
            }
            return guard.as_ref().expect("notified with result").clone();
        }

        struct Cleanup<'a> {
            state: &'a AppState,
            key: ThumbKey,
            slot: ThumbSlot,
            done: bool,
        }
        impl Drop for Cleanup<'_> {
            fn drop(&mut self) {
                self.state
                    .inflight_thumbs
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .remove(&self.key);
                if !self.done {
                    let (lock, cvar) = &*self.slot;
                    *lock.lock().unwrap_or_else(|p| p.into_inner()) = Some(Err(
                        crate::error::AppError::Internal("thumbnail render interrupted".into()),
                    ));
                    cvar.notify_all();
                }
            }
        }

        let mut cleanup = Cleanup {
            state: self,
            key,
            slot: Arc::clone(&slot),
            done: false,
        };
        let result = produce();
        {
            let (lock, cvar) = &*slot;
            *lock.lock().unwrap_or_else(|p| p.into_inner()) = Some(result.clone());
            cleanup.done = true;
            cvar.notify_all();
        }
        result
    }
}
