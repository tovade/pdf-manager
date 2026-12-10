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
/// A page with fewer characters of real text than this always gets recognized.
const MIN_EXISTING_TEXT: usize = 3;
/// A page with at least this many characters already has a real text layer.
const FULL_TEXT: usize = 300;
/// Share of the page that images must cover for a page with a little text (a watermark,
/// a page number, a scanner stamp) to still count as a scan.
const SCAN_COVERAGE: f64 = 0.5;
/// A recognized word mostly covered by existing text is already searchable: it is dropped
/// so the text isn't found twice.
const MAX_OVERLAP: f64 = 0.5;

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
        .limit_render_image_cache_size(true)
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
    if !force && !needs_ocr(&page)? {
        return Ok(None);
    }
    // PDFium reports the size as displayed (rotation applied).
    let render_width =
        ((page.width().value * OCR_DPI / 72.0).round() as i32).clamp(64, MAX_WIDTH_PX);
    let bitmap = page
        .render_with_config(&config(render_width))
        .map_err(pdf_err)?;
    let (width, height, rgb) = super::bitmap_to_rgb8(&bitmap)?;
    Ok(Some(OcrImage {
        width,
        height,
        rgb,
        render_width,
    }))
}

/// Whether a page still needs recognition: it has (almost) no text, or only a little text
/// on top of a scanned image (e.g. a watermark with the reader's name on every page).
fn needs_ocr(page: &PdfPage<'_>) -> AppResult<bool> {
    let text = page.text().map_err(pdf_err)?.all();
    let chars = text.chars().filter(|c| !c.is_whitespace()).count();
    if chars < MIN_EXISTING_TEXT {
        return Ok(true);
    }
    if chars >= FULL_TEXT {
        return Ok(false);
    }
    let page_area = f64::from(page.width().value) * f64::from(page.height().value);
    Ok(page_area > 0.0 && image_area(page.objects().iter()) / page_area >= SCAN_COVERAGE)
}

/// True if any object in `objects` (including nested Form XObjects) is an image.
fn has_image<'a>(mut objects: impl Iterator<Item = PdfPageObject<'a>>) -> bool {
    objects.any(|object| match &object {
        PdfPageObject::Image(_) => true,
        PdfPageObject::XObjectForm(form) => has_image(form.iter()),
        _ => false,
    })
}

/// Total area (points²) of the images among `objects`; a form XObject that holds an image
/// counts with its own bounds.
fn image_area<'a>(objects: impl Iterator<Item = PdfPageObject<'a>>) -> f64 {
    objects
        .map(|object| {
            let is_image = match &object {
                PdfPageObject::Image(_) => true,
                PdfPageObject::XObjectForm(form) => has_image(form.iter()),
                _ => false,
            };
            match object.bounds() {
                Ok(b) if is_image => {
                    let r = b.to_rect();
                    f64::from(r.width().value) * f64::from(r.height().value)
                }
                _ => 0.0,
            }
        })
        .sum()
}

/// `[left, bottom, right, top]` in user space.
type Rect = [f64; 4];

/// How much of `word` (0..1) the `boxes` cover (they're characters, so they don't overlap).
fn covered_share(word: Rect, boxes: &[Rect]) -> f64 {
    let area = (word[2] - word[0]) * (word[3] - word[1]);
    if area <= 0.0 {
        return 0.0;
    }
    let covered: f64 = boxes
        .iter()
        .map(|b| {
            let w = word[2].min(b[2]) - word[0].max(b[0]);
            let h = word[3].min(b[3]) - word[1].max(b[1]);
            if w > 0.0 && h > 0.0 { w * h } else { 0.0 }
        })
        .sum();
    (covered / area).min(1.0)
}

/// Boxes of the text a page already has (user space).
fn existing_text_boxes(page: &PdfPage<'_>) -> AppResult<Vec<Rect>> {
    let text = page.text().map_err(pdf_err)?;
    Ok(text
        .chars()
        .iter()
        .filter(|c| c.unicode_char().is_some_and(|ch| !ch.is_whitespace()))
        .filter_map(|c| {
            let b = c.loose_bounds().ok()?;
            Some([
                f64::from(b.left().value),
                f64::from(b.bottom().value),
                f64::from(b.right().value),
                f64::from(b.top().value),
            ])
        })
        .collect())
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

/// Affine pixel→page-point transform cached once per page instead of calling
/// `FPDF_DeviceToPage` four times per recognized word.
struct PixelToPage {
    origin: Vec2,
    dx: Vec2,
    dy: Vec2,
}

impl PixelToPage {
    fn for_page(page: &PdfPage<'_>, cfg: &PdfRenderConfig) -> AppResult<Self> {
        const STEP: i32 = 1024;
        let sample = |x: i32, y: i32| -> AppResult<Vec2> {
            let (px, py) = page.pixels_to_points(x, y, cfg).map_err(pdf_err)?;
            Ok((f64::from(px.value), f64::from(py.value)))
        };
        let origin = sample(0, 0)?;
        let right = sample(STEP, 0)?;
        let down = sample(0, STEP)?;
        let inv = 1.0 / f64::from(STEP);
        Ok(Self {
            origin,
            dx: ((right.0 - origin.0) * inv, (right.1 - origin.1) * inv),
            dy: ((down.0 - origin.0) * inv, (down.1 - origin.1) * inv),
        })
    }

    fn map(&self, x: i32, y: i32) -> Vec2 {
        let fx = f64::from(x);
        let fy = f64::from(y);
        (
            self.origin.0 + self.dx.0 * fx + self.dy.0 * fy,
            self.origin.1 + self.dx.1 * fx + self.dy.1 * fy,
        )
    }
}

fn add_word<'a>(
    doc: &PdfDocument<'a>,
    page: &mut PdfPage<'a>,
    font: PdfFontToken,
    to_page: &PixelToPage,
    word: &OcrWord,
    existing: &[Rect],
) -> AppResult<()> {
    let [l, t, r, b] = word.rect;
    // Display corners → user space; this also accounts for page rotation and crop box.
    let (tl, tr, bl, br) = (
        to_page.map(l, t),
        to_page.map(r, t),
        to_page.map(l, b),
        to_page.map(r, b),
    );
    let (width, height) = (len(sub(tr, tl)), len(sub(tl, bl)));
    if width < 0.5 || height < 0.5 {
        return Ok(());
    }
    let xs = [tl.0, tr.0, bl.0, br.0];
    let ys = [tl.1, tr.1, bl.1, br.1];
    let bounds = [
        xs.iter().copied().fold(f64::INFINITY, f64::min),
        ys.iter().copied().fold(f64::INFINITY, f64::min),
        xs.iter().copied().fold(f64::NEG_INFINITY, f64::max),
        ys.iter().copied().fold(f64::NEG_INFINITY, f64::max),
    ];
    if covered_share(bounds, existing) >= MAX_OVERLAP {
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
        let existing = existing_text_boxes(&page)?;
        page.set_content_regeneration_strategy(PdfPageContentRegenerationStrategy::Manual);
        let cfg = config(p.render_width);
        let to_page = PixelToPage::for_page(&page, &cfg)?;
        for word in &p.words {
            add_word(&doc, &mut page, font, &to_page, word, &existing)?;
        }
        page.regenerate_content().map_err(pdf_err)?;
    }
    super::save_buffered(&doc, dest)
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

#[cfg(test)]
mod tests {
    use super::covered_share;

    #[test]
    fn covered_share_measures_overlap_with_existing_text() {
        let word = [0.0, 0.0, 10.0, 10.0];
        assert_eq!(covered_share(word, &[]), 0.0);
        // Two characters covering the left and right halves.
        let chars = [[0.0, 0.0, 5.0, 10.0], [5.0, 0.0, 10.0, 10.0]];
        assert!((covered_share(word, &chars) - 1.0).abs() < 1e-9);
        // A character on another line touches nothing.
        assert_eq!(covered_share(word, &[[0.0, 20.0, 10.0, 30.0]]), 0.0);
        // Half of a character overlapping a quarter of the word.
        assert!((covered_share(word, &[[5.0, 5.0, 15.0, 15.0]]) - 0.25).abs() < 1e-9);
        assert_eq!(covered_share([0.0, 0.0, 0.0, 10.0], &chars), 0.0);
    }
}
