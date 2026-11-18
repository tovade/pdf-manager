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
    let mut out = pdfium.create_new_pdf().map_err(pdf_err)?;
    let mut sources: HashMap<&Path, PdfDocument<'_>> = HashMap::new();
    for (i, spec) in pages.iter().enumerate() {
        if spec.rotate.rem_euclid(90) != 0 {
            return Err(AppError::Internal(
                "rotation must be a multiple of 90°".into(),
            ));
        }
        if !sources.contains_key(spec.source.as_path()) {
            let doc = pdfium
                .load_pdf_from_file(&spec.source, None)
                .map_err(map_load_error)?;
            sources.insert(spec.source.as_path(), doc);
        }
        let src = &sources[spec.source.as_path()];
        if i64::from(spec.page_index) >= i64::from(src.pages().len()) {
            return Err(AppError::NotFound(format!(
                "Page {} doesn't exist in the source PDF.",
                spec.page_index + 1
            )));
        }
        let at = i as PdfPageIndex;
        out.pages_mut()
            .copy_page_from_document(src, spec.page_index as PdfPageIndex, at)
            .map_err(pdf_err)?;
        if spec.rotate.rem_euclid(360) != 0 {
            let mut page = out.pages().get(at).map_err(pdf_err)?;
            let current = degrees(page.rotation().map_err(pdf_err)?);
            page.set_rotation(from_degrees(current + spec.rotate));
        }
    }
    out.save_to_file(dest).map_err(pdf_err)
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
