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

use super::compose::ComposePage;
use super::form_fill::FormFill;
use super::ocr_layer::{OcrImage, OcrPage};
use crate::db::annotations::Annotation;
use crate::db::forms::FormWidget;
use crate::error::{AppError, AppResult};
use std::collections::HashMap;

/// A character and its box `[left, bottom, right, top]` in points (tests).
#[cfg(test)]
pub type CharBox = (char, [f32; 4]);

const IDLE_CLOSE: Duration = Duration::from_secs(4);
/// Maximum open PDFs cached on the worker thread (keeps an active OCR/viewer document warm
/// even while thumbnails for other documents render, while keeping Windows handles bounded).
const MAX_CACHED_DOCS: usize = 3;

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
        forms: Vec<FormWidget>,
        reply: mpsc::Sender<AppResult<()>>,
    },
    #[cfg(test)]
    Compose {
        pages: Vec<ComposePage>,
        dest: PathBuf,
        reply: mpsc::Sender<AppResult<()>>,
    },
    Organize {
        pages: Vec<ComposePage>,
        fills: HashMap<PathBuf, Vec<FormFill>>,
        tmp_dir: PathBuf,
        dest: PathBuf,
        reply: mpsc::Sender<AppResult<bool>>,
    },
    RenderForOcr {
        path: PathBuf,
        page: u32,
        force: bool,
        reply: mpsc::Sender<AppResult<Option<OcrImage>>>,
    },
    AddTextLayer {
        source: PathBuf,
        dest: PathBuf,
        pages: Vec<OcrPage>,
        reply: mpsc::Sender<AppResult<()>>,
    },
    FillForm {
        source: PathBuf,
        dest: PathBuf,
        fills: Vec<FormFill>,
        flatten: bool,
        reply: mpsc::Sender<AppResult<Option<Vec<String>>>>,
    },
    Release {
        reply: mpsc::Sender<()>,
    },
    #[cfg(test)]
    FieldValues {
        path: PathBuf,
        reply: mpsc::Sender<AppResult<Vec<(String, String)>>>,
    },
    #[cfg(test)]
    CharBoxes {
        path: PathBuf,
        page: u32,
        reply: mpsc::Sender<AppResult<Vec<CharBox>>>,
    },
    #[cfg(test)]
    Rasterize {
        source: PathBuf,
        dest: PathBuf,
        reply: mpsc::Sender<AppResult<()>>,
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

    /// PDFium can only be initialized once per process, so tests share one worker thread.
    #[cfg(test)]
    pub fn shared() -> Self {
        static WORKER: std::sync::OnceLock<PdfWorker> = std::sync::OnceLock::new();
        let worker = WORKER.get_or_init(|| Self::spawn(super::library_path(None)));
        Self {
            tx: worker.tx.clone(),
        }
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
        forms: Vec<FormWidget>,
    ) -> AppResult<()> {
        self.call(|reply| Job::Export {
            source: source.to_path_buf(),
            dest: dest.to_path_buf(),
            annotations,
            forms,
            reply,
        })
    }

    /// Renders a page for text recognition; `None` if it already has text (unless `force`).
    pub fn render_for_ocr(
        &self,
        path: &Path,
        page: u32,
        force: bool,
    ) -> AppResult<Option<OcrImage>> {
        self.call(|reply| Job::RenderForOcr {
            path: path.to_path_buf(),
            page,
            force,
            reply,
        })
    }

    /// Writes a copy of `source` with recognized words added as invisible text.
    pub fn add_text_layer(&self, source: &Path, dest: &Path, pages: Vec<OcrPage>) -> AppResult<()> {
        self.call(|reply| Job::AddTextLayer {
            source: source.to_path_buf(),
            dest: dest.to_path_buf(),
            pages,
            reply,
        })
    }

    /// Writes a copy of `source` with form values filled in by PDFium's form engine,
    /// optionally flattened. Returns the names of fields it couldn't fill, or `None` (and
    /// writes nothing) if the PDF has no form.
    pub fn fill_form(
        &self,
        source: &Path,
        dest: &Path,
        fills: Vec<FormFill>,
        flatten: bool,
    ) -> AppResult<Option<Vec<String>>> {
        self.call(|reply| Job::FillForm {
            source: source.to_path_buf(),
            dest: dest.to_path_buf(),
            fills,
            flatten,
            reply,
        })
    }

    /// Organizes pages into `dest`, keeping the first source's form when it has one (see
    /// `rearrange.rs`). Returns true if that form was kept.
    pub fn organize(
        &self,
        pages: Vec<ComposePage>,
        fills: HashMap<PathBuf, Vec<FormFill>>,
        tmp_dir: &Path,
        dest: &Path,
    ) -> AppResult<bool> {
        self.call(|reply| Job::Organize {
            pages,
            fills,
            tmp_dir: tmp_dir.to_path_buf(),
            dest: dest.to_path_buf(),
            reply,
        })
    }

    /// Writes a new PDF made of the given pages (tests; the app uses `organize`).
    #[cfg(test)]
    pub fn compose(&self, pages: Vec<ComposePage>, dest: &Path) -> AppResult<()> {
        self.call(|reply| Job::Compose {
            pages,
            dest: dest.to_path_buf(),
            reply,
        })
    }
}

#[cfg(test)]
impl PdfWorker {
    /// (field name, value) of every form widget, read with pdfium-render (tests): text and
    /// combo values, "on"/"off" for checkboxes, the group value for radio buttons.
    pub fn field_values(&self, path: &Path) -> AppResult<Vec<(String, String)>> {
        self.call(|reply| Job::FieldValues {
            path: path.to_path_buf(),
            reply,
        })
    }

    /// Each character of a page's text with its box `[left, bottom, right, top]` (points).
    pub fn char_boxes(&self, path: &Path, page: u32) -> AppResult<Vec<CharBox>> {
        self.call(|reply| Job::CharBoxes {
            path: path.to_path_buf(),
            page,
            reply,
        })
    }

    /// An image-only copy of `source`, like a scanned document.
    pub fn rasterize(&self, source: &Path, dest: &Path) -> AppResult<()> {
        self.call(|reply| Job::Rasterize {
            source: source.to_path_buf(),
            dest: dest.to_path_buf(),
            reply,
        })
    }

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

fn get_cached<'a, 'c>(
    pdfium: &'a Pdfium,
    cache: &'c mut Vec<(PathBuf, PdfDocument<'a>)>,
    path: &Path,
) -> AppResult<&'c PdfDocument<'a>> {
    if let Some(pos) = cache.iter().position(|(p, _)| p == path) {
        let last = cache.len() - 1;
        if pos != last {
            let entry = cache.remove(pos);
            cache.push(entry);
        }
        return Ok(&cache.last().expect("cache non-empty").1);
    }
    if cache.len() >= MAX_CACHED_DOCS {
        cache.remove(0);
    }
    let doc = pdfium
        .load_pdf_from_file(path, None)
        .map_err(map_load_error)?;
    cache.push((path.to_path_buf(), doc));
    Ok(&cache.last().expect("cache populated above").1)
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
                    #[cfg(test)]
                    Job::Compose { reply, .. } => drop(reply.send(Err(err()))),
                    Job::FillForm { reply, .. } => drop(reply.send(Err(err()))),
                    Job::Organize { reply, .. } => drop(reply.send(Err(err()))),
                    Job::RenderForOcr { reply, .. } => drop(reply.send(Err(err()))),
                    Job::AddTextLayer { reply, .. } => drop(reply.send(Err(err()))),
                    #[cfg(test)]
                    Job::Rasterize { reply, .. } => drop(reply.send(Err(err()))),
                    #[cfg(test)]
                    Job::CharBoxes { reply, .. } => drop(reply.send(Err(err()))),
                    #[cfg(test)]
                    Job::FieldValues { reply, .. } => drop(reply.send(Err(err()))),
                    Job::Release { reply } => drop(reply.send(())),
                    #[cfg(test)]
                    Job::Text { reply, .. } => drop(reply.send(Err(err()))),
                }
            }
            return;
        }
    };

    let mut cache: Vec<(PathBuf, PdfDocument<'_>)> = Vec::with_capacity(MAX_CACHED_DOCS);
    loop {
        let job = match rx.recv_timeout(IDLE_CLOSE) {
            Ok(job) => job,
            Err(RecvTimeoutError::Timeout) => {
                cache.clear();
                continue;
            }
            Err(RecvTimeoutError::Disconnected) => break,
        };
        match job {
            Job::Release { reply } => {
                cache.clear();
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
                // Probing is one-off (imports, changed external files) and must see the file
                // as it is now, so never reuse a cached handle; don't cache either. A probe
                // means the file is being (re)validated, so drop any older handle to it too,
                // or later thumbnails/OCR would render the previous contents.
                cache.retain(|(p, _)| p != &path);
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
                let result = get_cached(pdfium, &mut cache, &path)
                    .and_then(|doc| super::thumbs::render(doc, page, width));
                let _ = reply.send(result);
            }
            Job::Export {
                source,
                dest,
                annotations,
                forms,
                reply,
            } => {
                // Exports load their own (mutable) copy.
                cache.retain(|(p, _)| p != &source);
                let result = super::export::export(pdfium, &source, &dest, &annotations, &forms);
                let _ = reply.send(result);
            }
            Job::RenderForOcr {
                path,
                page,
                force,
                reply,
            } => {
                let result = get_cached(pdfium, &mut cache, &path)
                    .and_then(|doc| super::ocr_layer::render_page(doc, page, force));
                let _ = reply.send(result);
            }
            Job::AddTextLayer {
                source,
                dest,
                pages,
                reply,
            } => {
                // `RenderForOcr` just cached `source`; drop it before opening a mutable copy.
                cache.retain(|(p, _)| p != &source);
                let _ = reply.send(super::ocr_layer::add_text_layer(
                    pdfium, &source, &dest, &pages,
                ));
            }
            #[cfg(test)]
            Job::FieldValues { path, reply } => {
                let result = pdfium
                    .load_pdf_from_file(&path, None)
                    .map_err(map_load_error)
                    .map(|doc| {
                        let mut out = Vec::new();
                        for page in doc.pages().iter() {
                            for annotation in page.annotations().iter() {
                                let Some(field) = annotation.as_form_field() else {
                                    continue;
                                };
                                let name = field.name().unwrap_or_default();
                                let value = match field {
                                    PdfFormField::Text(f) => f.value().unwrap_or_default(),
                                    PdfFormField::Checkbox(f) => if f.is_checked().unwrap_or(false)
                                    {
                                        "on"
                                    } else {
                                        "off"
                                    }
                                    .into(),
                                    PdfFormField::RadioButton(f) => {
                                        f.group_value().unwrap_or_default()
                                    }
                                    PdfFormField::ComboBox(f) => f.value().unwrap_or_default(),
                                    _ => continue,
                                };
                                out.push((name, value));
                            }
                        }
                        out
                    });
                let _ = reply.send(result);
            }
            #[cfg(test)]
            Job::CharBoxes { path, page, reply } => {
                let result = pdfium
                    .load_pdf_from_file(&path, None)
                    .map_err(map_load_error)
                    .and_then(|doc| {
                        let page = doc.pages().get(page as PdfPageIndex).map_err(pdf_err)?;
                        let text = page.text().map_err(pdf_err)?;
                        Ok(text
                            .chars()
                            .iter()
                            .filter_map(|c| {
                                let b = c.loose_bounds().ok()?;
                                Some((
                                    c.unicode_char()?,
                                    [
                                        b.left().value,
                                        b.bottom().value,
                                        b.right().value,
                                        b.top().value,
                                    ],
                                ))
                            })
                            .collect())
                    });
                let _ = reply.send(result);
            }
            #[cfg(test)]
            Job::Rasterize {
                source,
                dest,
                reply,
            } => {
                let _ = reply.send(super::ocr_layer::rasterize(pdfium, &source, &dest));
            }
            Job::FillForm {
                source,
                dest,
                fills,
                flatten,
                reply,
            } => {
                // The fill opens its own copy; drop a cached handle on the same file first.
                cache.retain(|(p, _)| p != &source);
                let _ = reply.send(super::form_fill::fill(
                    pdfium, &source, &dest, &fills, flatten,
                ));
            }
            Job::Organize {
                pages,
                fills,
                tmp_dir,
                dest,
                reply,
            } => {
                // It opens the sources itself; release cached handles to them first.
                cache.retain(|(p, _)| !pages.iter().any(|x| &x.source == p));
                let _ = reply.send(super::rearrange::organize(
                    pdfium, &pages, &fills, &tmp_dir, &dest,
                ));
            }
            #[cfg(test)]
            Job::Compose { pages, dest, reply } => {
                let _ = reply.send(super::compose::compose(pdfium, &pages, &dest));
            }
        }
    }
}

pub(crate) fn render_error(e: PdfiumError) -> AppError {
    pdf_err(e)
}
