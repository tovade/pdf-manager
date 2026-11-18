//! Making a scanned PDF searchable: each page is rendered (PDFium worker), its words are
//! recognized (OCR engine, on the calling thread) and a copy is written with the words as an
//! invisible text layer. The source is never modified.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::error::{AppError, AppResult};
use crate::ocr::Ocr;
use crate::pdf::ocr_layer::OcrPage;
use crate::pdf::worker::{PdfProbe, PdfWorker};

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct OcrStats {
    pub pages_recognized: u32,
    /// Pages that already had text (left as they are).
    pub pages_skipped: u32,
    pub words: u32,
}

/// Recognizes the pages of `source` and, if any page needed it, writes the searchable copy
/// to `dest`. Pages that already have text are skipped unless `force`. Checks `cancel`
/// between pages.
pub fn make_searchable(
    pdf: &PdfWorker,
    ocr: &Ocr,
    source: &Path,
    dest: &Path,
    force: bool,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(u32, u32),
) -> AppResult<OcrStats> {
    let page_count = pdf.probe(source)?.page_count;
    let mut stats = OcrStats::default();
    let mut pages = Vec::new();
    for index in 0..page_count {
        if cancel.load(Ordering::Relaxed) {
            return Err(AppError::Cancelled(
                "Text recognition was cancelled.".into(),
            ));
        }
        progress(index, page_count);
        match pdf.render_for_ocr(source, index, force)? {
            None => stats.pages_skipped += 1,
            Some(image) => {
                let words = ocr.recognize(&image.rgb, image.width, image.height)?;
                stats.pages_recognized += 1;
                stats.words += words.len() as u32;
                pages.push(OcrPage {
                    page_index: index,
                    render_width: image.render_width,
                    words,
                });
            }
        }
    }
    progress(page_count, page_count);
    if stats.pages_recognized > 0 {
        pdf.add_text_layer(source, dest, pages)?;
    }
    Ok(stats)
}
