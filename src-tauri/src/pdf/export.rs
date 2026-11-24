//! Flattens annotations into a copy of a PDF (runs on the PDFium worker thread).
//!
//! Annotations are stored in PDF user space, so they're drawn with their stored coordinates.
//! Everything is vector: strokes/shapes become path objects, text becomes real text objects
//! in an embedded TrueType font (Unicode-capable CID font), so the result is searchable and
//! selectable. Layout constants mirror `src/features/annotations/text-layout.ts` and
//! `shapes.ts` so the export matches the screen.

use std::collections::BTreeMap;
use std::f64::consts::PI;
use std::path::Path;

use pdfium_render::prelude::*;

use super::worker::map_load_error;
use crate::db::annotations::{Annotation, AnnotationPayload};
use crate::db::forms::FormWidget;
use crate::error::{AppError, AppResult};

pub(crate) const FONT: &[u8] = include_bytes!("../../../assets/fonts/NotoSans-Regular.ttf");
const TEXT_PADDING: f64 = 4.0;
const LINE_HEIGHT: f64 = 1.3;
const BASELINE: f64 = 1.0;
const HIGHLIGHTER_OPACITY: f64 = 0.35;
/// Side of a sticky note's icon in points (`NOTE_SIZE` in `shapes.ts`).
pub const NOTE_SIZE: f64 = 20.0;

fn pdf_err(e: PdfiumError) -> AppError {
    AppError::Pdf(e.to_string())
}

fn pt(v: f64) -> PdfPoints {
    PdfPoints::new(v as f32)
}

/// Parses `#rrggbb` / `#rrggbbaa`, multiplying alpha by `opacity`.
pub fn parse_color(s: &str, opacity: f64) -> PdfColor {
    let hex = s.trim_start_matches('#');
    let byte = |i: usize| {
        hex.get(i..i + 2)
            .and_then(|h| u8::from_str_radix(h, 16).ok())
    };
    let (r, g, b) = (
        byte(0).unwrap_or(0),
        byte(2).unwrap_or(0),
        byte(4).unwrap_or(0),
    );
    let a = if hex.len() >= 8 {
        byte(6).unwrap_or(255)
    } else {
        255
    };
    let alpha = (f64::from(a) * opacity).round().clamp(0.0, 255.0) as u8;
    PdfColor::new(r, g, b, alpha)
}

/// Arrowhead barbs, identical to `arrowHead()` in `geometry.ts`.
pub fn arrow_head(from: (f64, f64), tip: (f64, f64), width: f64) -> [(f64, f64); 2] {
    let len = (width * 4.0).max(8.0);
    let angle = (tip.1 - from.1).atan2(tip.0 - from.0);
    let spread = PI / 7.0;
    [
        (
            tip.0 - len * (angle - spread).cos(),
            tip.1 - len * (angle - spread).sin(),
        ),
        (
            tip.0 - len * (angle + spread).cos(),
            tip.1 - len * (angle + spread).sin(),
        ),
    ]
}

/// For a page displayed with /Rotate `r`: user-space unit vectors pointing display-right
/// and display-up. Text drawn with this basis reads upright on screen.
pub fn display_basis(rotation: i32) -> ((f64, f64), (f64, f64)) {
    match rotation.rem_euclid(360) {
        90 => ((0.0, 1.0), (-1.0, 0.0)),
        180 => ((-1.0, 0.0), (0.0, -1.0)),
        270 => ((0.0, -1.0), (1.0, 0.0)),
        _ => ((1.0, 0.0), (0.0, 1.0)),
    }
}

fn polyline<'a>(
    doc: &PdfDocument<'a>,
    points: &[(f64, f64)],
    stroke: PdfColor,
    width: f64,
    closed: bool,
    fill: Option<PdfColor>,
) -> AppResult<Option<PdfPagePathObject<'a>>> {
    let Some(&(x0, y0)) = points.first() else {
        return Ok(None);
    };
    let stroke_color = if width > 0.0 { Some(stroke) } else { None };
    let mut path = PdfPagePathObject::new(
        doc,
        pt(x0),
        pt(y0),
        stroke_color,
        stroke_color.map(|_| pt(width)),
        fill,
    )
    .map_err(pdf_err)?;
    if points.len() == 1 {
        // A dot: a zero-length segment with round caps.
        path.line_to(pt(x0 + 0.01), pt(y0)).map_err(pdf_err)?;
    }
    for &(x, y) in &points[1..] {
        path.line_to(pt(x), pt(y)).map_err(pdf_err)?;
    }
    if closed {
        path.close_path().map_err(pdf_err)?;
    }
    path.set_fill_and_stroke_mode(
        if fill.is_some() {
            PdfPathFillMode::Winding
        } else {
            PdfPathFillMode::None
        },
        stroke_color.is_some(),
    )
    .map_err(pdf_err)?;
    Ok(Some(path))
}

fn round_ends(path: &mut PdfPagePathObject<'_>) -> AppResult<()> {
    path.set_line_cap(PdfPageObjectLineCap::Round)
        .map_err(pdf_err)?;
    path.set_line_join(PdfPageObjectLineJoin::Round)
        .map_err(pdf_err)
}

fn add_path<'a>(
    objects: &mut PdfPageObjects<'a>,
    path: Option<PdfPagePathObject<'a>>,
) -> AppResult<()> {
    if let Some(path) = path {
        objects.add_path_object(path).map_err(pdf_err)?;
    }
    Ok(())
}

/// Builds the page objects for one annotation and adds them to `page`.
fn draw<'a>(
    doc: &PdfDocument<'a>,
    page: &mut PdfPage<'a>,
    font: Option<PdfFontToken>,
    payload: &AnnotationPayload,
) -> AppResult<()> {
    if let AnnotationPayload::Note { x, y, text, color } = payload {
        // A real PDF note (not page content), so other viewers show the comment.
        let half = NOTE_SIZE / 2.0;
        let mut note = page
            .annotations_mut()
            .create_text_annotation(text)
            .map_err(pdf_err)?;
        note.set_bounds(PdfRect::new(
            pt(y - half),
            pt(x - half),
            pt(y + half),
            pt(x + half),
        ))
        .map_err(pdf_err)?;
        note.set_stroke_color(parse_color(color, 1.0))
            .map_err(pdf_err)?;
        return Ok(());
    }

    let objects = page.objects_mut();
    let mut add = |path: Option<PdfPagePathObject<'a>>| add_path(objects, path);

    match payload {
        AnnotationPayload::Pen {
            points,
            color,
            width,
            outline,
        } => {
            let c = parse_color(color, 1.0);
            if outline.len() >= 3 {
                let pts: Vec<_> = outline.iter().map(|p| (p[0], p[1])).collect();
                add(polyline(doc, &pts, c, 0.0, true, Some(c))?)?;
            } else {
                let pts: Vec<_> = points.iter().map(|p| (p[0], p[1])).collect();
                let mut path = polyline(doc, &pts, c, *width, false, None)?;
                if let Some(p) = path.as_mut() {
                    round_ends(p)?;
                }
                add(path)?;
            }
        }
        AnnotationPayload::Highlighter {
            points,
            color,
            width,
        } => {
            let pts: Vec<_> = points.iter().map(|p| (p[0], p[1])).collect();
            let c = parse_color(color, HIGHLIGHTER_OPACITY);
            let mut path = polyline(doc, &pts, c, *width, false, None)?;
            if let Some(p) = path.as_mut() {
                round_ends(p)?;
                p.set_blend_mode(PdfPageObjectBlendMode::Multiply)
                    .map_err(pdf_err)?;
            }
            add(path)?;
        }
        AnnotationPayload::Rect {
            x,
            y,
            width,
            height,
            stroke,
            fill,
            stroke_width,
        } => {
            let pts = [
                (*x, *y),
                (x + width, *y),
                (x + width, y + height),
                (*x, y + height),
            ];
            let fill = fill.as_deref().map(|f| parse_color(f, 1.0));
            let mut path = polyline(
                doc,
                &pts,
                parse_color(stroke, 1.0),
                *stroke_width,
                true,
                fill,
            )?;
            if let Some(p) = path.as_mut() {
                p.set_line_join(PdfPageObjectLineJoin::Miter)
                    .map_err(pdf_err)?;
            }
            add(path)?;
        }
        AnnotationPayload::Ellipse {
            x,
            y,
            width,
            height,
            stroke,
            fill,
            stroke_width,
        } => {
            let fill = fill.as_deref().map(|f| parse_color(f, 1.0));
            let rect = PdfRect::new(pt(*y), pt(*x), pt(y + height), pt(x + width));
            let mut path = PdfPagePathObject::new_ellipse(
                doc,
                rect,
                Some(parse_color(stroke, 1.0)),
                Some(pt(*stroke_width)),
                fill,
            )
            .map_err(pdf_err)?;
            path.set_fill_and_stroke_mode(
                if fill.is_some() {
                    PdfPathFillMode::Winding
                } else {
                    PdfPathFillMode::None
                },
                *stroke_width > 0.0,
            )
            .map_err(pdf_err)?;
            add(Some(path))?;
        }
        AnnotationPayload::Line {
            x1,
            y1,
            x2,
            y2,
            color,
            width,
        } => {
            let mut path = polyline(
                doc,
                &[(*x1, *y1), (*x2, *y2)],
                parse_color(color, 1.0),
                *width,
                false,
                None,
            )?;
            if let Some(p) = path.as_mut() {
                round_ends(p)?;
            }
            add(path)?;
        }
        AnnotationPayload::Arrow {
            x1,
            y1,
            x2,
            y2,
            color,
            width,
        } => {
            let c = parse_color(color, 1.0);
            let mut shaft = polyline(doc, &[(*x1, *y1), (*x2, *y2)], c, *width, false, None)?;
            if let Some(p) = shaft.as_mut() {
                round_ends(p)?;
            }
            add(shaft)?;
            let [l, r] = arrow_head((*x1, *y1), (*x2, *y2), *width);
            let mut head = polyline(doc, &[l, (*x2, *y2), r], c, *width, true, Some(c))?;
            if let Some(p) = head.as_mut() {
                round_ends(p)?;
            }
            add(head)?;
        }
        AnnotationPayload::Text {
            x,
            y,
            font_size,
            color,
            lines,
            rotation,
            ..
        } => {
            let Some(font) = font else {
                return Ok(());
            };
            let (right, up) = display_basis(*rotation);
            let fill = parse_color(color, 1.0);
            for (i, line) in lines.iter().enumerate() {
                if line.trim().is_empty() {
                    continue;
                }
                // Baseline origin: from the box's display top-left, go right by the padding
                // and down by the baseline offset (display axes, mapped to user space).
                let down = TEXT_PADDING + font_size * BASELINE + i as f64 * font_size * LINE_HEIGHT;
                let ox = x + right.0 * TEXT_PADDING - up.0 * down;
                let oy = y + right.1 * TEXT_PADDING - up.1 * down;
                let mut text =
                    PdfPageTextObject::new(doc, line, font, pt(*font_size)).map_err(pdf_err)?;
                text.set_fill_color(fill).map_err(pdf_err)?;
                text.transform(
                    right.0 as f32,
                    right.1 as f32,
                    up.0 as f32,
                    up.1 as f32,
                    ox as f32,
                    oy as f32,
                )
                .map_err(pdf_err)?;
                objects.add_text_object(text).map_err(pdf_err)?;
            }
        }
        AnnotationPayload::Note { .. } => unreachable!("notes are handled above"),
    }
    Ok(())
}

/// How close (in points) a PDF widget's rectangle must be to a saved form widget to be
/// treated as the same widget.
const WIDGET_MATCH_TOLERANCE: f32 = 1.0;

/// Removes the page's own form widgets at the given rectangles (the user filled those
/// fields; their values are drawn instead). Other fields stay fillable.
fn remove_filled_widgets(page: &mut PdfPage<'_>, rects: &[[f64; 4]]) -> AppResult<()> {
    let matches = |b: &PdfRect| {
        rects.iter().any(|r| {
            let near = |a: PdfPoints, v: f64| (a.value - v as f32).abs() <= WIDGET_MATCH_TOLERANCE;
            near(b.left(), r[0].min(r[2]))
                && near(b.bottom(), r[1].min(r[3]))
                && near(b.right(), r[0].max(r[2]))
                && near(b.top(), r[1].max(r[3]))
        })
    };
    let annotations = page.annotations_mut();
    // Walk backwards so removals don't shift the indices still to visit.
    for index in (0..annotations.len()).rev() {
        let annotation = annotations.get(index).map_err(pdf_err)?;
        let filled = annotation.annotation_type() == PdfPageAnnotationType::Widget
            && annotation.bounds().is_ok_and(|b| matches(&b));
        if filled {
            annotations.delete_annotation(annotation).map_err(pdf_err)?;
        }
    }
    Ok(())
}

/// Writes `source` + flattened `annotations` and filled form fields to `dest`. `source` is
/// never modified.
pub fn export(
    pdfium: &Pdfium,
    source: &Path,
    dest: &Path,
    annotations: &[Annotation],
    forms: &[FormWidget],
) -> AppResult<()> {
    let mut doc = pdfium
        .load_pdf_from_file(source, None)
        .map_err(map_load_error)?;

    let is_text = |p: &AnnotationPayload| matches!(p, AnnotationPayload::Text { .. });
    let needs_font = annotations.iter().any(|a| is_text(&a.payload))
        || forms.iter().flat_map(|f| &f.drawing).any(is_text);
    let font = if needs_font {
        Some(
            doc.fonts_mut()
                .load_true_type_from_bytes(FONT, true)
                .map_err(pdf_err)?,
        )
    } else {
        None
    };

    // Per page: filled form widgets (drawn first, as part of the page) then annotations.
    let mut by_page: BTreeMap<i64, (Vec<&FormWidget>, Vec<&Annotation>)> = BTreeMap::new();
    for f in forms {
        by_page.entry(f.page_index).or_default().0.push(f);
    }
    for a in annotations {
        by_page.entry(a.page_index).or_default().1.push(a);
    }
    let page_count = i64::from(doc.pages().len());
    for (page_index, (widgets, mut items)) in by_page {
        if page_index < 0 || page_index >= page_count {
            continue;
        }
        items.sort_by_key(|a| a.z_index);
        let mut page = doc
            .pages()
            .get(page_index as PdfPageIndex)
            .map_err(pdf_err)?;
        // Regenerate the content stream once per page instead of after every object.
        page.set_content_regeneration_strategy(PdfPageContentRegenerationStrategy::Manual);
        if !widgets.is_empty() {
            let rects: Vec<[f64; 4]> = widgets.iter().map(|w| w.rect).collect();
            remove_filled_widgets(&mut page, &rects)?;
        }
        for payload in widgets.iter().flat_map(|w| &w.drawing) {
            draw(&doc, &mut page, font, payload)?;
        }
        for a in items {
            draw(&doc, &mut page, font, &a.payload)?;
        }
        page.regenerate_content().map_err(pdf_err)?;
    }

    doc.save_to_file(dest).map_err(pdf_err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_colors_with_alpha() {
        let c = parse_color("#ff8000", 1.0);
        assert_eq!(
            (c.red(), c.green(), c.blue(), c.alpha()),
            (255, 128, 0, 255)
        );
        assert_eq!(parse_color("#ff000033", 1.0).alpha(), 0x33);
        assert_eq!(parse_color("#000000", HIGHLIGHTER_OPACITY).alpha(), 89);
    }

    #[test]
    fn display_basis_is_orthonormal_and_matches_rotation() {
        for r in [0, 90, 180, 270, -90] {
            let ((rx, ry), (ux, uy)) = display_basis(r);
            assert!((rx * ux + ry * uy).abs() < 1e-9);
            // Right-handed in user space (up is right rotated 90° counter-clockwise).
            assert!((ux - -ry).abs() < 1e-9 && (uy - rx).abs() < 1e-9);
        }
        assert_eq!(display_basis(90).0, (0.0, 1.0));
    }

    #[test]
    fn arrow_head_matches_frontend_formula() {
        let [l, r] = arrow_head((0.0, 0.0), (100.0, 0.0), 2.0);
        assert!((l.0 - r.0).abs() < 1e-9 && (l.1 + r.1).abs() < 1e-9);
        assert!(l.0 < 100.0);
    }
}
