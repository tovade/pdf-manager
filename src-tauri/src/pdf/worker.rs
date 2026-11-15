//! A dedicated thread that owns PDFium. PDFium is not thread-safe, so every PDF operation
//! (probing imports, rendering thumbnails, exporting) is sent here as a job and the caller
//! blocks on a reply channel (callers are already on blocking threads).
//!
//! The most recently used document stays open for a few seconds so that bursts of
//! thumbnail requests for the same file don't re-parse it. Call [`PdfWorker::release`]
//! before renaming/deleting files: on Windows an open handle would block the operation.

use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::Duration;

use pdfium_render::prelude::*;

use crate::db::annotations::Annotation;
use crate::error::{AppError, AppResult};

const IDLE_CLOSE: Duration = Duration::from_secs(4);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProbeInfo {
    pub page_count: u32,
}

enum Job {
    Probe {
        path: PathBuf,
        reply: mpsc::Sender<AppResult<ProbeInfo>>,
    },
    Thumbnail {
        path: PathBuf,
        page: u32,
        width: u32,
        reply: mpsc::Sender<AppResult<Vec<u8>>>,
    },
    Export {
        source: PathBuf,
        dest: PathBuf,
        annotations: Vec<Annotation>,
        reply: mpsc::Sender<AppResult<()>>,
    },
    Release {
        reply: mpsc::Sender<()>,
    },
    #[cfg(test)]
    Text {
        path: PathBuf,
        page: u32,
        reply: mpsc::Sender<AppResult<String>>,
    },
}

/// Something that can validate a PDF and count its pages. Abstracted so storage logic can be
/// unit-tested without the PDFium binary.
pub trait PdfProbe: Send + Sync {
    fn probe(&self, path: &Path) -> AppResult<ProbeInfo>;
    fn release(&self);
}

pub struct PdfWorker {
    tx: mpsc::Sender<Job>,
}

impl PdfWorker {
    /// Starts the worker thread. If the library can't be loaded the worker still runs and
    /// answers every job with a clear error, so the rest of the app keeps working.
    pub fn spawn(library_path: PathBuf) -> Self {
        let (tx, rx) = mpsc::channel::<Job>();
        std::thread::Builder::new()
            .name("pdfium".into())
            .spawn(move || run(library_path, rx))
            .expect("failed to spawn pdfium thread");
        Self { tx }
    }

    fn call<T>(&self, make: impl FnOnce(mpsc::Sender<AppResult<T>>) -> Job) -> AppResult<T> {
        let (reply, rx) = mpsc::channel();
        self.tx
            .send(make(reply))
            .map_err(|_| AppError::Pdf("PDF engine stopped".into()))?;
        rx.recv()
            .map_err(|_| AppError::Pdf("PDF engine stopped".into()))?
    }

    pub fn thumbnail(&self, path: &Path, page: u32, width: u32) -> AppResult<Vec<u8>> {
        self.call(|reply| Job::Thumbnail {
            path: path.to_path_buf(),
            page,
            width,
            reply,
        })
    }
    pub fn export(
        &self,
        source: &Path,
        dest: &Path,
        annotations: Vec<Annotation>,
    ) -> AppResult<()> {
        self.call(|reply| Job::Export {
            source: source.to_path_buf(),
            dest: dest.to_path_buf(),
            annotations,
            reply,
        })
    }
}

#[cfg(test)]
impl PdfWorker {
    /// Extracted text of a page (tests: proves exported text is real text).
    pub fn page_text(&self, path: &Path, page: u32) -> AppResult<String> {
        self.call(|reply| Job::Text {
            path: path.to_path_buf(),
            page,
            reply,
        })
    }
}

impl PdfProbe for PdfWorker {
    fn probe(&self, path: &Path) -> AppResult<ProbeInfo> {
        self.call(|reply| Job::Probe {
            path: path.to_path_buf(),
            reply,
        })
    }

    /// Closes any cached document so its file handle is released.
    fn release(&self) {
        let (reply, rx) = mpsc::channel();
        if self.tx.send(Job::Release { reply }).is_ok() {
            let _ = rx.recv();
        }
    }
}

/// Maps PDFium load errors to user-facing errors.
pub fn map_load_error(e: PdfiumError) -> AppError {
    match e {
        PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::PasswordError) => {
            AppError::PasswordProtected(
                "This PDF is password-protected. Password-protected PDFs aren't supported yet."
                    .into(),
            )
        }
        PdfiumError::PdfiumLibraryInternalError(
            PdfiumInternalError::FormatError | PdfiumInternalError::FileError,
        ) => AppError::InvalidPdf("The file is damaged or isn't a valid PDF.".into()),
        PdfiumError::IoError(io) => io.into(),
        other => AppError::Pdf(other.to_string()),
    }
}

fn pdf_err(e: PdfiumError) -> AppError {
    AppError::Pdf(e.to_string())
}

fn run(library_path: PathBuf, rx: mpsc::Receiver<Job>) {
    let pdfium = match Pdfium::bind_to_library(&library_path) {
        Ok(bindings) => Ok(Pdfium::new(bindings)),
        Err(e) => Err(format!(
            "PDF engine not available ({}): {e}. Run `bun run fetch-pdfium`.",
            library_path.display()
        )),
    };
    let pdfium = match &pdfium {
        Ok(p) => p,
        Err(msg) => {
            eprintln!("[pdfium] {msg}");
            // Answer every job with the load error.
            for job in rx {
                let err = || AppError::Pdf(msg.clone());
                match job {
                    Job::Probe { reply, .. } => drop(reply.send(Err(err()))),
                    Job::Thumbnail { reply, .. } => drop(reply.send(Err(err()))),
                    Job::Export { reply, .. } => drop(reply.send(Err(err()))),
                    Job::Release { reply } => drop(reply.send(())),
                    #[cfg(test)]
                    Job::Text { reply, .. } => drop(reply.send(Err(err()))),
                }
            }
            return;
        }
    };

    let mut cache: Option<(PathBuf, PdfDocument<'_>)> = None;
    loop {
        let job = match rx.recv_timeout(IDLE_CLOSE) {
            Ok(job) => job,
            Err(RecvTimeoutError::Timeout) => {
                cache = None;
                continue;
            }
            Err(RecvTimeoutError::Disconnected) => break,
        };
        match job {
            Job::Release { reply } => {
                cache = None;
                let _ = reply.send(());
            }
            #[cfg(test)]
            Job::Text { path, page, reply } => {
                let result = pdfium
                    .load_pdf_from_file(&path, None)
                    .map_err(map_load_error)
                    .and_then(|doc| {
                        let page = doc.pages().get(page as PdfPageIndex).map_err(pdf_err)?;
                        Ok(page.text().map_err(pdf_err)?.all())
                    });
                let _ = reply.send(result);
            }
            Job::Probe { path, reply } => {
                // Probing is one-off (imports); don't cache.
                let result = pdfium
                    .load_pdf_from_file(&path, None)
                    .map_err(map_load_error)
                    .and_then(|doc| {
                        let n = doc.pages().len();
                        if n <= 0 {
                            return Err(AppError::InvalidPdf("The PDF has no pages.".into()));
                        }
                        Ok(ProbeInfo {
                            page_count: n as u32,
                        })
                    });
                let _ = reply.send(result);
            }
            Job::Thumbnail {
                path,
                page,
                width,
                reply,
            } => {
                if cache.as_ref().is_none_or(|(p, _)| p != &path) {
                    cache = None;
                    match pdfium.load_pdf_from_file(&path, None) {
                        Ok(doc) => cache = Some((path.clone(), doc)),
                        Err(e) => {
                            let _ = reply.send(Err(map_load_error(e)));
                            continue;
                        }
                    }
                }
                let (_, doc) = cache.as_ref().expect("cache populated above");
                let _ = reply.send(super::thumbs::render(doc, page, width));
            }
            Job::Export {
                source,
                dest,
                annotations,
                reply,
            } => {
                // Exports load their own (mutable) copy.
                if cache.as_ref().is_some_and(|(p, _)| p == &source) {
                    cache = None;
                }
                let result = super::export::export(pdfium, &source, &dest, &annotations);
                let _ = reply.send(result);
            }
        }
    }
}

pub(crate) fn render_error(e: PdfiumError) -> AppError {
    pdf_err(e)
}
