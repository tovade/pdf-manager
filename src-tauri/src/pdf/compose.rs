//! Builds a new PDF from a list of pages taken from one or more source PDFs. This one
//! operation covers reordering, rotating, deleting pages and merging documents. Sources are
//! never modified.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use pdfium_render::prelude::*;

use super::worker::map_load_error;
use crate::error::{AppError, AppResult};

/// One output page: page `page_index` of `source`, turned by an extra `rotate` degrees
/// (a multiple of 90, clockwise) on top of its own rotation.
#[derive(Debug, Clone)]
pub struct ComposePage {
    pub source: PathBuf,
    pub page_index: u32,
    pub rotate: i32,
}

fn pdf_err(e: PdfiumError) -> AppError {
    AppError::Pdf(e.to_string())
}

fn degrees(r: PdfPageRenderRotation) -> i32 {
    match r {
        PdfPageRenderRotation::None => 0,
        PdfPageRenderRotation::Degrees90 => 90,
        PdfPageRenderRotation::Degrees180 => 180,
        PdfPageRenderRotation::Degrees270 => 270,
    }
}

fn from_degrees(d: i32) -> PdfPageRenderRotation {
    match d.rem_euclid(360) {
        90 => PdfPageRenderRotation::Degrees90,
        180 => PdfPageRenderRotation::Degrees180,
        270 => PdfPageRenderRotation::Degrees270,
        _ => PdfPageRenderRotation::None,
    }
}

pub fn compose(pdfium: &Pdfium, pages: &[ComposePage], dest: &Path) -> AppResult<()> {
    if pages.is_empty() {
        return Err(AppError::Internal("no pages to save".into()));
    }
    for spec in pages {
        if spec.rotate.rem_euclid(90) != 0 {
            return Err(AppError::Internal(
                "rotation must be a multiple of 90°".into(),
            ));
        }
    }
    let mut out = pdfium.create_new_pdf().map_err(pdf_err)?;
    let mut sources: HashMap<&Path, PdfDocument<'_>> = HashMap::new();
    let mut i = 0;
    while i < pages.len() {
        let source_path = pages[i].source.as_path();
        if !sources.contains_key(source_path) {
            let doc = pdfium
                .load_pdf_from_file(source_path, None)
                .map_err(map_load_error)?;
            sources.insert(source_path, doc);
        }
        let src = &sources[source_path];
        let src_len = i64::from(src.pages().len());

        // Batch contiguous pages from the same source into one `FPDF_ImportPages` call so
        // PDFium shares fonts, ICC profiles and XObjects across them instead of duplicating.
        let run_start = i;
        let mut page_list = String::new();
        while i < pages.len() && pages[i].source.as_path() == source_path {
            if i64::from(pages[i].page_index) >= src_len {
                return Err(AppError::NotFound(format!(
                    "Page {} doesn't exist in the source PDF.",
                    pages[i].page_index + 1
                )));
            }
            if !page_list.is_empty() {
                page_list.push(',');
            }
            use std::fmt::Write as _;
            let _ = write!(page_list, "{}", pages[i].page_index + 1);
            i += 1;
        }
        out.pages_mut()
            .copy_pages_from_document(src, &page_list, run_start as PdfPageIndex)
            .map_err(pdf_err)?;

        for (offset, spec) in pages[run_start..i].iter().enumerate() {
            if spec.rotate.rem_euclid(360) != 0 {
                let at = (run_start + offset) as PdfPageIndex;
                let mut page = out.pages().get(at).map_err(pdf_err)?;
                let current = degrees(page.rotation().map_err(pdf_err)?);
                page.set_rotation(from_degrees(current + spec.rotate));
            }
        }
    }
    super::save_buffered(&out, dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotation_degrees_wrap() {
        assert_eq!(degrees(from_degrees(270 + 180)), 90);
        assert_eq!(degrees(from_degrees(-90)), 270);
        assert_eq!(degrees(from_degrees(360)), 0);
    }
}
