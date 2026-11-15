//! Thumbnail rendering (runs on the PDFium worker thread).

use pdfium_render::prelude::*;

use super::worker::render_error;
use crate::error::{AppError, AppResult};

/// Allowed widths are snapped to a few buckets so the cache stays small.
pub fn snap_width(requested: u32) -> u32 {
    const BUCKETS: [u32; 5] = [96, 160, 240, 360, 512];
    BUCKETS
        .iter()
        .copied()
        .find(|&b| b >= requested)
        .unwrap_or(BUCKETS[BUCKETS.len() - 1])
}

/// Renders `page` at `width` pixels and returns JPEG bytes.
pub fn render(doc: &PdfDocument<'_>, page: u32, width: u32) -> AppResult<Vec<u8>> {
    let pages = doc.pages();
    if page as i64 >= pages.len() as i64 {
        return Err(AppError::NotFound("Page out of range".into()));
    }
    let page = pages.get(page as PdfPageIndex).map_err(render_error)?;
    let w = width as Pixels;
    let config = PdfRenderConfig::new()
        .set_target_width(w)
        .set_maximum_height(w * 3)
        .set_clear_color(PdfColor::WHITE)
        .render_form_data(true);
    let bitmap = page.render_with_config(&config).map_err(render_error)?;
    let image = bitmap.as_image().map_err(render_error)?.to_rgb8();

    let mut out = Vec::with_capacity(32 * 1024);
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 82)
        .encode_image(&image)
        .map_err(|e| AppError::Internal(format!("thumbnail encode failed: {e}")))?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::snap_width;

    #[test]
    fn snaps_to_buckets() {
        assert_eq!(snap_width(1), 96);
        assert_eq!(snap_width(160), 160);
        assert_eq!(snap_width(161), 240);
        assert_eq!(snap_width(5000), 512);
    }
}
