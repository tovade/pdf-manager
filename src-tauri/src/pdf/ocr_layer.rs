//! PDFium side of OCR (runs on the worker thread): rendering pages to images for the
//! recognizer, and writing the recognized words back as an invisible text layer, so the
//! copy is searchable and selectable while looking exactly like the original.

use std::path::Path;

use pdfium_render::prelude::*;

use super::export::FONT;
use super::worker::map_load_error;
use crate::error::{AppError, AppResult};
use crate::ocr::OcrWord;

/// Rendering resolution for recognition (text of ~10pt comes out ~28 px tall).
const OCR_DPI: f32 = 200.0;
const MAX_WIDTH_PX: i32 = 3000;
/// A page with at least this many characters of real text already counts as searchable.
const MIN_EXISTING_TEXT: usize = 3;

fn pdf_err(e: PdfiumError) -> AppError {
    AppError::Pdf(e.to_string())
}

/// The render settings for a page `width_px` wide. Used both to render the image and to map
/// the recognized pixel boxes back to page coordinates, so the two always agree.
fn config(width_px: i32) -> PdfRenderConfig {
    PdfRenderConfig::new()
        .set_target_width(width_px)
        .set_maximum_height(width_px * 4)
        .set_clear_color(PdfColor::WHITE)
        .render_form_data(true)
}

/// A page rendered for recognition: RGB bytes plus the width it was rendered at.
pub struct OcrImage {
    pub rgb: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub render_width: i32,
}

/// Renders `page_index` for recognition, or returns `None` if the page already has text
/// (unless `force`).
pub fn render_page(
    doc: &PdfDocument<'_>,
    page_index: u32,
    force: bool,
) -> AppResult<Option<OcrImage>> {
    let pages = doc.pages();
    if i64::from(page_index) >= i64::from(pages.len()) {
        return Err(AppError::NotFound("Page out of range".into()));
    }
    let page = pages.get(page_index as PdfPageIndex).map_err(pdf_err)?;
    if !force {
        let text = page.text().map_err(pdf_err)?.all();
        if text.chars().filter(|c| !c.is_whitespace()).count() >= MIN_EXISTING_TEXT {
            return Ok(None);
        }
    }
    // PDFium reports the size as displayed (rotation applied).
    let render_width =
        ((page.width().value * OCR_DPI / 72.0).round() as i32).clamp(64, MAX_WIDTH_PX);
    let bitmap = page
        .render_with_config(&config(render_width))
        .map_err(pdf_err)?;
    let image = bitmap.as_image().map_err(pdf_err)?.to_rgb8();
    Ok(Some(OcrImage {
        width: image.width(),
        height: image.height(),
        rgb: image.into_raw(),
        render_width,
    }))
}

/// The recognized words of one page, in the pixel space of its render.
pub struct OcrPage {
    pub page_index: u32,
    pub render_width: i32,
    pub words: Vec<OcrWord>,
}

type Vec2 = (f64, f64);

fn sub(a: Vec2, b: Vec2) -> Vec2 {
    (a.0 - b.0, a.1 - b.1)
}

fn len(v: Vec2) -> f64 {
    v.0.hypot(v.1)
}

fn add_word<'a>(
    doc: &PdfDocument<'a>,
    page: &mut PdfPage<'a>,
    font: PdfFontToken,
    cfg: &PdfRenderConfig,
    word: &OcrWord,
) -> AppResult<()> {
    let [l, t, r, b] = word.rect;
    let to_page = |x: i32, y: i32| -> AppResult<Vec2> {
        let (px, py) = page.pixels_to_points(x, y, cfg).map_err(pdf_err)?;
        Ok((f64::from(px.value), f64::from(py.value)))
    };
    // Display corners → user space; this also accounts for page rotation and crop box.
    let (tl, tr, bl) = (to_page(l, t)?, to_page(r, t)?, to_page(l, b)?);
    let (width, height) = (len(sub(tr, tl)), len(sub(tl, bl)));
    if width < 0.5 || height < 0.5 {
        return Ok(());
    }
    let right = (sub(tr, tl).0 / width, sub(tr, tl).1 / width);
    let up = (sub(tl, bl).0 / height, sub(tl, bl).1 / height);

    // Font size ≈ box height; the baseline sits a little above the box bottom (descenders).
    let size = height * 0.85;
    let origin = (bl.0 + up.0 * height * 0.18, bl.1 + up.1 * height * 0.18);
    let mut text = PdfPageTextObject::new(doc, &word.text, font, PdfPoints::new(size as f32))
        .map_err(pdf_err)?;
    // Stretch the run to the word's width so selection highlights match the image.
    let natural = text.width().map(|w| f64::from(w.value)).unwrap_or(0.0);
    let sx = if natural > 0.1 { width / natural } else { 1.0 };
    text.transform(
        (right.0 * sx) as f32,
        (right.1 * sx) as f32,
        up.0 as f32,
        up.1 as f32,
        origin.0 as f32,
        origin.1 as f32,
    )
    .map_err(pdf_err)?;
    text.set_render_mode(PdfPageTextRenderMode::Invisible)
        .map_err(pdf_err)?;
    page.objects_mut().add_text_object(text).map_err(pdf_err)?;
    Ok(())
}

/// Writes a copy of `source` with the recognized words added as invisible text.
pub fn add_text_layer(
    pdfium: &Pdfium,
    source: &Path,
    dest: &Path,
    pages: &[OcrPage],
) -> AppResult<()> {
    let mut doc = pdfium
        .load_pdf_from_file(source, None)
        .map_err(map_load_error)?;
    let font = doc
        .fonts_mut()
        .load_true_type_from_bytes(FONT, true)
        .map_err(pdf_err)?;
    for p in pages {
        if p.words.is_empty() || i64::from(p.page_index) >= i64::from(doc.pages().len()) {
            continue;
        }
        let mut page = doc
            .pages()
            .get(p.page_index as PdfPageIndex)
            .map_err(pdf_err)?;
        page.set_content_regeneration_strategy(PdfPageContentRegenerationStrategy::Manual);
        let cfg = config(p.render_width);
        for word in &p.words {
            add_word(&doc, &mut page, font, &cfg, word)?;
        }
        page.regenerate_content().map_err(pdf_err)?;
    }
    doc.save_to_file(dest).map_err(pdf_err)
}

/// Test helper: an image-only copy of `source` (like a scan), rendered at 150 dpi.
#[cfg(test)]
pub fn rasterize(pdfium: &Pdfium, source: &Path, dest: &Path) -> AppResult<()> {
    let src = pdfium
        .load_pdf_from_file(source, None)
        .map_err(map_load_error)?;
    let mut out = pdfium.create_new_pdf().map_err(pdf_err)?;
    for page in src.pages().iter() {
        let (w, h) = (page.width(), page.height());
        let px = (w.value * 150.0 / 72.0) as i32;
        let image = page
            .render_with_config(&config(px))
            .map_err(pdf_err)?
            .as_image()
            .map_err(pdf_err)?;
        let mut new_page = out
            .pages_mut()
            .create_page_at_end(PdfPagePaperSize::Custom(w, h))
            .map_err(pdf_err)?;
        let object = PdfPageImageObject::new_with_size(&out, &image, w, h).map_err(pdf_err)?;
        new_page
            .objects_mut()
            .add_image_object(object)
            .map_err(pdf_err)?;
    }
    out.save_to_file(dest).map_err(pdf_err)
}
