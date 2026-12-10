pub mod compose;
pub mod export;
pub mod form_fill;
pub mod ocr_layer;
pub mod raw;
pub mod rearrange;
pub mod thumbs;
pub mod worker;

#[cfg(test)]
pub mod test_pdf;

use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use pdfium_render::prelude::{PdfBitmap, PdfDocument, Pdfium};

use crate::error::{AppError, AppResult};

/// Writes a PDFium document through a 256 KiB buffered writer (pdfium-render's own
/// `save_to_file` passes an unbuffered `File`, causing thousands of tiny write syscalls).
pub(crate) fn save_buffered(doc: &PdfDocument<'_>, dest: &Path) -> AppResult<()> {
    let mut out = BufWriter::with_capacity(256 * 1024, File::create(dest)?);
    doc.save_to_writer(&mut out)
        .map_err(|e| AppError::Pdf(e.to_string()))?;
    out.flush()?;
    Ok(())
}

/// Extracts packed RGB8 bytes `(width, height, rgb)` from a rendered `PdfBitmap` in a
/// single heap allocation by compacting the RGBA buffer in place (avoids allocating a
/// `DynamicImage` plus a separate `RgbImage` copy).
pub(crate) fn bitmap_to_rgb8(bitmap: &PdfBitmap<'_>) -> AppResult<(u32, u32, Vec<u8>)> {
    let width =
        u32::try_from(bitmap.width()).map_err(|_| AppError::Pdf("invalid bitmap width".into()))?;
    let height = u32::try_from(bitmap.height())
        .map_err(|_| AppError::Pdf("invalid bitmap height".into()))?;
    let pixels = (width as usize)
        .checked_mul(height as usize)
        .ok_or_else(|| AppError::Pdf("bitmap dimensions overflow".into()))?;
    let mut buf = bitmap.as_rgba_bytes();
    if buf.len() == pixels * 4 {
        for i in 0..pixels {
            let src = i * 4;
            let dst = i * 3;
            buf[dst] = buf[src];
            buf[dst + 1] = buf[src + 1];
            buf[dst + 2] = buf[src + 2];
        }
        buf.truncate(pixels * 3);
        return Ok((width, height, buf));
    }
    let image = bitmap
        .as_image()
        .map_err(|e| AppError::Pdf(e.to_string()))?
        .to_rgb8();
    Ok((image.width(), image.height(), image.into_raw()))
}

/// Locates the bundled PDFium library: `PDFIUM_DYNAMIC_LIB_PATH` (dir) wins, then the app's
/// resource dir (`<resources>/pdfium/`), then the source tree (dev/tests).
pub fn library_path(resource_dir: Option<PathBuf>) -> PathBuf {
    if let Some(dir) = std::env::var_os("PDFIUM_DYNAMIC_LIB_PATH") {
        return Pdfium::pdfium_platform_library_name_at_path(&PathBuf::from(dir));
    }
    if let Some(dir) = resource_dir {
        let candidate = Pdfium::pdfium_platform_library_name_at_path(&dir.join("pdfium"));
        if candidate.is_file() {
            return candidate;
        }
    }
    Pdfium::pdfium_platform_library_name_at_path(
        &PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/pdfium"),
    )
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::OnceLock;

    use super::test_pdf::{minimal_pdf, minimal_pdf_with};
    use super::worker::{PdfProbe, PdfWorker};
    use crate::db::annotations::{Annotation, AnnotationPayload};
    use crate::error::AppError;

    /// PDFium can only be initialized once per process, so tests share one worker.
    fn worker() -> &'static PdfWorker {
        static WORKER: OnceLock<PdfWorker> = OnceLock::new();
        WORKER.get_or_init(|| PdfWorker::spawn(super::library_path(None)))
    }

    /// Exercises the real PDFium library (fetched by `bun run fetch-pdfium`).
    #[test]
    fn real_pdfium_probes_renders_and_rejects_garbage() {
        let dir = tempfile::tempdir().unwrap();
        let good = dir.path().join("good.pdf");
        std::fs::write(&good, minimal_pdf(3, "Hello")).unwrap();
        let w = worker();

        assert_eq!(w.probe(&good).unwrap().page_count, 3);

        let jpeg = w.thumbnail(&good, 1, 160).unwrap();
        assert_eq!(&jpeg[..3], &[0xFF, 0xD8, 0xFF], "JPEG magic");
        let img = image::load_from_memory(&jpeg).unwrap();
        assert_eq!(img.width(), 160);
        assert!(img.height() > 200, "portrait page keeps its aspect ratio");

        assert!(matches!(
            w.thumbnail(&good, 9, 160),
            Err(AppError::NotFound(_))
        ));

        let corrupt = dir.path().join("corrupt.pdf");
        std::fs::write(&corrupt, b"%PDF-1.7\nthis is not really a pdf").unwrap();
        assert!(matches!(w.probe(&corrupt), Err(AppError::InvalidPdf(_))));

        // Releasing closes the cached handle so the file can be removed (matters on Windows).
        w.release();
        std::fs::remove_file(&good).unwrap();
    }

    fn ann(page: i64, z: i64, payload: AnnotationPayload) -> Annotation {
        Annotation {
            id: crate::db::new_id(),
            document_id: "doc".into(),
            page_index: page,
            z_index: z,
            payload,
        }
    }

    fn red_square(page: i64) -> Annotation {
        ann(
            page,
            0,
            AnnotationPayload::Rect {
                x: 100.0,
                y: 100.0,
                width: 150.0,
                height: 150.0,
                stroke: "#ff0000".into(),
                fill: Some("#ff0000".into()),
                stroke_width: 2.0,
            },
        )
    }

    /// Renders `page` 512 px wide; returns the RGB pixel at display point (x, y) in points.
    fn pixel_at(path: &Path, page: u32, display_width_pt: f64, x: f64, y: f64) -> [u8; 3] {
        let jpeg = worker().thumbnail(path, page, 512).unwrap();
        let img = image::load_from_memory(&jpeg).unwrap().to_rgb8();
        let s = 512.0 / display_width_pt;
        img.get_pixel((x * s) as u32, (y * s) as u32).0
    }

    fn is_red([r, g, b]: [u8; 3]) -> bool {
        r > 200 && g < 80 && b < 80
    }

    fn sample_annotations() -> Vec<Annotation> {
        let line = "Hello PDFShelf \u{2014} \u{fc}n\u{ef}c\u{f6}d\u{e9}".to_string();
        vec![
            red_square(0),
            ann(
                0,
                1,
                AnnotationPayload::Pen {
                    points: vec![[300.0, 300.0, 0.5], [400.0, 350.0, 0.5]],
                    color: "#0000ff".into(),
                    width: 3.0,
                    outline: vec![
                        [300.0, 298.0],
                        [400.0, 348.0],
                        [400.0, 352.0],
                        [300.0, 302.0],
                    ],
                },
            ),
            ann(
                0,
                2,
                AnnotationPayload::Highlighter {
                    points: vec![[72.0, 700.0, 0.5], [300.0, 700.0, 0.5]],
                    color: "#facc15".into(),
                    width: 14.0,
                },
            ),
            ann(
                0,
                3,
                AnnotationPayload::Arrow {
                    x1: 400.0,
                    y1: 100.0,
                    x2: 500.0,
                    y2: 200.0,
                    color: "#16a34a".into(),
                    width: 2.0,
                },
            ),
            ann(
                0,
                4,
                AnnotationPayload::Ellipse {
                    x: 400.0,
                    y: 400.0,
                    width: 100.0,
                    height: 60.0,
                    stroke: "#9333ea".into(),
                    fill: None,
                    stroke_width: 2.0,
                },
            ),
            ann(
                0,
                5,
                AnnotationPayload::Line {
                    x1: 72.0,
                    y1: 50.0,
                    x2: 540.0,
                    y2: 50.0,
                    color: "#000000".into(),
                    width: 1.0,
                },
            ),
            ann(
                1,
                0,
                AnnotationPayload::Text {
                    x: 72.0,
                    y: 500.0,
                    width: 300.0,
                    height: 40.0,
                    text: line.clone(),
                    font_size: 16.0,
                    color: "#000000".into(),
                    lines: vec![line],
                    rotation: 0,
                },
            ),
        ]
    }

    /// End-to-end export: annotations land exactly where the frontend's geometry puts them
    /// (also on a rotated page, and despite an unbalanced `cm` left in the original content),
    /// text is real extractable text, and the source file is untouched.
    #[test]
    fn export_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("src.pdf");
        let rotated_src = dir.path().join("rotated.pdf");
        // The trailing `cm` is never restored: without isolation, everything drawn afterwards
        // would come out at half scale.
        std::fs::write(
            &src,
            minimal_pdf_with(2, "Original", 0, "0.5 0 0 0.5 0 0 cm"),
        )
        .unwrap();
        std::fs::write(&rotated_src, minimal_pdf_with(1, "Rotated", 90, "")).unwrap();
        let src_before = std::fs::read(&src).unwrap();

        let w = worker();
        let out = dir.path().join("out.pdf");
        w.export(&src, &out, sample_annotations(), vec![]).unwrap();

        // Opens fine, same page count, original untouched.
        assert_eq!(w.probe(&out).unwrap().page_count, 2);
        assert_eq!(std::fs::read(&src).unwrap(), src_before);

        // Red square centred at user (175, 175) = display (175, 792 - 175) when unrotated.
        assert!(is_red(pixel_at(&out, 0, 612.0, 175.0, 792.0 - 175.0)));
        let [r, g, b] = pixel_at(&out, 0, 612.0, 60.0, 792.0 - 175.0);
        assert!(r > 230 && g > 230 && b > 230, "background stays white");

        // Real, extractable text, including characters outside Latin-1.
        let text = w.page_text(&out, 1).unwrap();
        assert!(text.contains("Hello PDFShelf"), "got {text:?}");
        assert!(text.contains("\u{fc}n\u{ef}c\u{f6}d\u{e9}"), "got {text:?}");

        // Rotated page: user (175, 175) displays at (y - y0, x - x0) = (175, 175).
        let rotated_out = dir.path().join("rotated-out.pdf");
        w.export(&rotated_src, &rotated_out, vec![red_square(0)], vec![])
            .unwrap();
        assert!(is_red(pixel_at(&rotated_out, 0, 792.0, 175.0, 175.0)));
        w.release();
    }

    /// Sticky notes become real PDF text (note) annotations carrying the comment, not page
    /// content, so other viewers show them as notes.
    #[test]
    fn export_writes_notes_as_pdf_text_annotations() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("src.pdf");
        std::fs::write(&src, minimal_pdf(1, "Notes")).unwrap();
        let w = worker();
        let out = dir.path().join("out.pdf");
        let note = ann(
            0,
            0,
            AnnotationPayload::Note {
                x: 300.0,
                y: 400.0,
                text: "Check this".into(),
                color: "#facc15".into(),
            },
        );
        w.export(&src, &out, vec![note], vec![]).unwrap();

        let bytes = std::fs::read(&out).unwrap();
        let has = |needle: &[u8]| bytes.windows(needle.len()).any(|w| w == needle);
        assert!(
            has(b"/Subtype/Text") || has(b"/Subtype /Text"),
            "a note annotation"
        );
        assert!(has(b"/Annots"), "attached to the page");
        // Not drawn into the page: the text layer is unchanged.
        assert_eq!(
            w.page_text(&out, 0).unwrap().trim(),
            w.page_text(&src, 0).unwrap().trim()
        );
        w.release();
    }

    /// Filled form fields: the PDF's own widget is removed and the saved drawing is drawn
    /// into the page instead; fields the user didn't fill keep their widget.
    #[test]
    fn export_replaces_filled_form_widgets_with_their_drawing() {
        use super::test_pdf::form_pdf;
        use crate::db::forms::FormWidget;

        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("form.pdf");
        std::fs::write(&src, form_pdf()).unwrap();
        let is_blue = |[r, g, b]: [u8; 3]| b > 200 && r < 80 && g < 80;
        let is_green = |[r, g, b]: [u8; 3]| g > 200 && r < 80 && b < 80;
        let is_white = |[r, g, b]: [u8; 3]| r > 230 && g > 230 && b > 230;
        let w = worker();
        // Display y = 792 - user y (unrotated Letter page).
        assert!(is_blue(pixel_at(&src, 0, 612.0, 250.0, 177.0)));
        assert!(is_green(pixel_at(&src, 0, 612.0, 120.0, 272.0)));

        let out = dir.path().join("out.pdf");
        let filled = FormWidget {
            page_index: 0,
            // Corners in any order, within the match tolerance.
            rect: [300.4, 630.0, 100.0, 599.6],
            drawing: vec![AnnotationPayload::Rect {
                x: 105.0,
                y: 605.0,
                width: 20.0,
                height: 20.0,
                stroke: "#ff0000".into(),
                fill: Some("#ff0000".into()),
                stroke_width: 1.0,
            }],
        };
        w.export(&src, &out, vec![red_square(0)], vec![filled])
            .unwrap();

        assert!(
            is_white(pixel_at(&out, 0, 612.0, 250.0, 177.0)),
            "widget removed"
        );
        assert!(
            is_red(pixel_at(&out, 0, 612.0, 115.0, 177.0)),
            "drawing added"
        );
        assert!(
            is_green(pixel_at(&out, 0, 612.0, 120.0, 272.0)),
            "other field kept"
        );
        assert!(
            is_red(pixel_at(&out, 0, 612.0, 175.0, 792.0 - 175.0)),
            "annotations too"
        );
        w.release();
    }

    /// OCR end to end: a scan (image-only page) gets an invisible text layer that makes it
    /// searchable without changing how it looks; pages with text are skipped; cancel works.
    /// Needs the models from `bun run fetch-ocr-models`.
    #[test]
    fn ocr_makes_a_scan_searchable() {
        use std::sync::atomic::AtomicBool;

        use crate::ocr::{Ocr, models_dir};
        use crate::searchable::make_searchable;

        let dir = tempfile::tempdir().unwrap();
        let text_pdf = dir.path().join("text.pdf");
        let scan = dir.path().join("scan.pdf");
        std::fs::write(&text_pdf, minimal_pdf(1, "Hello Scanner")).unwrap();
        let w = worker();
        w.rasterize(&text_pdf, &scan).unwrap();
        assert!(
            w.page_text(&scan, 0).unwrap().trim().is_empty(),
            "the scan has no text"
        );

        let ocr = Ocr::new(models_dir(None));
        let out = dir.path().join("out.pdf");
        let mut calls = Vec::new();
        let stats = make_searchable(
            w,
            &ocr,
            &scan,
            &out,
            false,
            &AtomicBool::new(false),
            &mut |d, t| {
                calls.push((d, t));
            },
        )
        .unwrap();
        assert_eq!((stats.pages_recognized, stats.pages_skipped), (1, 0));
        assert!(stats.words >= 3, "{stats:?}");
        assert_eq!(calls, [(0, 1), (1, 1)]);
        let text = w.page_text(&out, 0).unwrap();
        assert!(
            text.contains("Hello") && text.contains("Scanner"),
            "got {text:?}"
        );
        // The invisible words sit where the visible ones are (selection/search highlights).
        let first_h = |path: &Path| {
            w.char_boxes(path, 0)
                .unwrap()
                .into_iter()
                .find(|(c, _)| *c == 'H')
                .map(|(_, b)| b)
                .expect("an H")
        };
        let (real, ocr_box) = (first_h(&text_pdf), first_h(&out));
        let center = |b: [f32; 4]| ((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0);
        let (rc, oc) = (center(real), center(ocr_box));
        assert!(
            (rc.0 - oc.0).abs() < 8.0 && (rc.1 - oc.1).abs() < 8.0,
            "real H at {real:?}, OCR H at {ocr_box:?}"
        );
        assert_eq!(
            w.thumbnail(&scan, 0, 240).unwrap(),
            w.thumbnail(&out, 0, 240).unwrap(),
            "the text layer is invisible"
        );

        // A page that already has text is left alone, and nothing is written.
        let none = dir.path().join("none.pdf");
        let stats = make_searchable(
            w,
            &ocr,
            &text_pdf,
            &none,
            false,
            &AtomicBool::new(false),
            &mut |_, _| {},
        )
        .unwrap();
        assert_eq!((stats.pages_recognized, stats.pages_skipped), (0, 1));
        assert!(!none.exists());

        let cancelled = make_searchable(
            w,
            &ocr,
            &scan,
            &none,
            false,
            &AtomicBool::new(true),
            &mut |_, _| {},
        );
        assert!(matches!(cancelled, Err(AppError::Cancelled(_))));
        w.release();
    }

    /// Filling with PDFium's form engine: values land in the real fields (which stay
    /// fillable and get a regenerated appearance), or are baked into the page when
    /// flattening. Fields that don't exist are reported back.
    #[test]
    fn form_fill_writes_real_values_or_flattens() {
        use super::form_fill::FormFill;
        use super::test_pdf::fillable_form_pdf;
        use crate::db::forms::FormValue;

        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("form.pdf");
        std::fs::write(&src, fillable_form_pdf()).unwrap();
        let before = std::fs::read(&src).unwrap();
        let fill = |name: &str, value: FormValue, display: Option<&str>| FormFill {
            field_name: name.into(),
            value,
            display: display.map(str::to_string),
        };
        let fills = vec![
            fill(
                "name",
                FormValue::Text {
                    value: "Ada Lovelace".into(),
                },
                Some("ADA LOVELACE"),
            ),
            fill("agree", FormValue::Checkbox { checked: true }, None),
            fill(
                "size",
                FormValue::Radio {
                    selected: Some("M".into()),
                },
                None,
            ),
            fill(
                "country",
                FormValue::Choice {
                    selected: vec!["de".into()],
                    indices: vec![1],
                },
                None,
            ),
            fill("missing", FormValue::Text { value: "x".into() }, None),
        ];
        let w = worker();

        let fillable = dir.path().join("fillable.pdf");
        let missed = w
            .fill_form(&src, &fillable, fills.clone(), false)
            .unwrap()
            .expect("has a form");
        let values = w.field_values(&fillable).unwrap();
        assert_eq!(missed, ["missing"]);
        let value_of = |name: &str| {
            values
                .iter()
                .find(|(n, _)| n == name)
                .map(|(_, v)| v.clone())
                .unwrap_or_else(|| panic!("no field {name} in {values:?}"))
        };
        assert_eq!(
            value_of("name"),
            "Ada Lovelace",
            "the raw value, not the display text"
        );
        assert_eq!(value_of("agree"), "on");
        assert_eq!(value_of("size"), "M");
        assert!(
            ["de", "Germany"].contains(&value_of("country").as_str()),
            "{values:?}"
        );
        // The name field's new appearance shows ink (it was empty before).
        let inked = |path: &Path| {
            (0..20).any(|i| {
                let [r, g, b] = pixel_at(path, 0, 612.0, 206.0 + i as f64 * 4.0, 792.0 - 699.0);
                r < 120 && g < 120 && b < 120
            })
        };
        assert!(!inked(&src));
        assert!(inked(&fillable));

        let flat = dir.path().join("flat.pdf");
        w.fill_form(&src, &flat, fills, true).unwrap();
        assert!(w.field_values(&flat).unwrap().is_empty(), "no fields left");
        let text = w.page_text(&flat, 0).unwrap();
        assert!(
            text.contains("ADA LOVELACE"),
            "flattened with the display text: {text:?}"
        );
        assert!(inked(&flat));

        // A PDF without a form: nothing to do, nothing written.
        let plain = dir.path().join("plain.pdf");
        std::fs::write(&plain, minimal_pdf(1, "No form")).unwrap();
        let none = dir.path().join("none.pdf");
        assert_eq!(w.fill_form(&plain, &none, vec![], true).unwrap(), None);
        assert!(!none.exists());

        w.release();
        assert_eq!(
            std::fs::read(&src).unwrap(),
            before,
            "the source is untouched"
        );
    }

    /// Organizing keeps the first PDF's form: reordered/rotated in place it stays fillable,
    /// while a repeated page and other PDFs' pages come from flattened copies (their values
    /// baked in, no duplicate fields). Without a form in the first PDF, forms of the others
    /// are flattened with their values.
    #[test]
    fn organize_keeps_the_first_form_and_flattens_the_rest() {
        use std::collections::HashMap;

        use super::compose::ComposePage;
        use super::form_fill::FormFill;
        use super::test_pdf::fillable_form_pdf;
        use crate::db::forms::FormValue;

        let dir = tempfile::tempdir().unwrap();
        let form = dir.path().join("form.pdf");
        let other = dir.path().join("other.pdf");
        std::fs::write(&form, [fillable_form_pdf(), Vec::new()].concat()).unwrap();
        std::fs::write(&other, minimal_pdf(2, "Other")).unwrap();
        let fills = HashMap::from([(
            form.clone(),
            vec![FormFill {
                field_name: "name".into(),
                value: FormValue::Text {
                    value: "Grace Hopper".into(),
                },
                display: None,
            }],
        )]);
        let page = |source: &Path, page_index, rotate| ComposePage {
            source: source.to_path_buf(),
            page_index,
            rotate,
        };
        let w = worker();

        let out = dir.path().join("out.pdf");
        let kept = w
            .organize(
                vec![page(&other, 1, 0), page(&form, 0, 90), page(&form, 0, 0)],
                fills.clone(),
                dir.path(),
                &out,
            )
            .unwrap();
        assert!(!kept, "the first page's PDF has no form");
        assert!(w.field_values(&out).unwrap().is_empty());
        // (Page 1 is the same page turned 90°, where PDFium extracts no text.)
        assert!(w.page_text(&out, 2).unwrap().contains("Grace Hopper"));

        let out = dir.path().join("kept.pdf");
        let kept = w
            .organize(
                vec![page(&form, 0, 90), page(&other, 1, 0), page(&form, 0, 0)],
                fills,
                dir.path(),
                &out,
            )
            .unwrap();
        assert!(kept);
        assert_eq!(w.probe(&out).unwrap().page_count, 3);
        let names: Vec<String> = w
            .field_values(&out)
            .unwrap()
            .into_iter()
            .map(|(n, _)| n)
            .collect();
        assert_eq!(
            names.iter().filter(|n| *n == "name").count(),
            1,
            "the form is still there, once: {names:?}"
        );
        assert!(w.page_text(&out, 1).unwrap().contains("Other - page 2"));
        assert!(
            w.page_text(&out, 2).unwrap().contains("Grace Hopper"),
            "the repeat is flattened"
        );
        let landscape = |i: u32| {
            let img = image::load_from_memory(&w.thumbnail(&out, i, 160).unwrap()).unwrap();
            img.width() > img.height()
        };
        assert!(landscape(0) && !landscape(2));
        // Only the temp copies' files were created next to the output, and removed again.
        let leftovers = std::fs::read_dir(dir.path()).unwrap().count();
        assert_eq!(leftovers, 4, "form, other, out, kept");
        w.release();
    }

    /// Composing: pages come out in the requested order from several sources, the extra
    /// rotation adds to the page's own `/Rotate`, and the sources are untouched.
    #[test]
    fn compose_reorders_rotates_and_merges() {
        use super::compose::ComposePage;

        let dir = tempfile::tempdir().unwrap();
        let alpha = dir.path().join("alpha.pdf");
        let beta = dir.path().join("beta.pdf");
        std::fs::write(&alpha, minimal_pdf(3, "Alpha")).unwrap();
        std::fs::write(&beta, minimal_pdf_with(2, "Beta", 90, "")).unwrap();
        let alpha_before = std::fs::read(&alpha).unwrap();

        let page = |source: &Path, page_index, rotate| ComposePage {
            source: source.to_path_buf(),
            page_index,
            rotate,
        };
        let w = worker();
        let out = dir.path().join("out.pdf");
        // Beta's pages have /Rotate 90. (PDFium extracts no text from pages displayed at
        // 90/270 degrees here, so order is checked via text on upright pages and rotation via
        // the thumbnail's shape.)
        w.compose(
            vec![
                page(&beta, 1, 270),
                page(&alpha, 2, 180),
                page(&alpha, 0, 0),
                page(&alpha, 1, 90),
                page(&beta, 0, 0),
            ],
            &out,
        )
        .unwrap();

        assert_eq!(w.probe(&out).unwrap().page_count, 5);
        for (i, label) in [
            (0, "Beta - page 2"),
            (1, "Alpha - page 3"),
            (2, "Alpha - page 1"),
        ] {
            let text = w.page_text(&out, i).unwrap();
            assert!(text.contains(label), "page {i}: got {text:?}");
        }
        let landscape = |i: u32| {
            let img = image::load_from_memory(&w.thumbnail(&out, i, 160).unwrap()).unwrap();
            img.width() > img.height()
        };
        assert!(!landscape(0), "90 + 270 = 360: upright");
        assert!(!landscape(1), "0 + 180");
        assert!(!landscape(2));
        assert!(landscape(3), "0 + 90");
        assert!(landscape(4), "keeps its own /Rotate 90");

        assert!(matches!(
            w.compose(vec![page(&alpha, 7, 0)], &dir.path().join("bad.pdf")),
            Err(AppError::NotFound(_))
        ));
        w.release();
        assert_eq!(std::fs::read(&alpha).unwrap(), alpha_before);
    }

    /// An image-only "scan" whose page is stored sideways with `/Rotate 90`, so it displays
    /// upright (common for scanners): rasterize a page displayed at 270°, then turn it back.
    fn rotated_scan(dir: &Path, label: &str) -> std::path::PathBuf {
        use super::compose::ComposePage;

        let text = dir.join("rotated-text.pdf");
        let sideways = dir.join("sideways.pdf");
        let scan = dir.join("rotated-scan.pdf");
        std::fs::write(&text, minimal_pdf_with(1, label, 270, "")).unwrap();
        worker().rasterize(&text, &sideways).unwrap();
        worker()
            .compose(
                vec![ComposePage {
                    source: sideways,
                    page_index: 0,
                    rotate: 90,
                }],
                &scan,
            )
            .unwrap();
        scan
    }

    /// OCR on a page with `/Rotate`: recognition sees the upright render, and the words are
    /// mapped back through the rotation into the page's own coordinates.
    #[test]
    fn ocr_handles_rotated_pages() {
        use std::sync::atomic::AtomicBool;

        use crate::ocr::{Ocr, models_dir};
        use crate::searchable::make_searchable;

        let dir = tempfile::tempdir().unwrap();
        let scan = rotated_scan(dir.path(), "Rotated Scanner");
        let w = worker();
        let img = image::load_from_memory(&w.thumbnail(&scan, 0, 240).unwrap()).unwrap();
        assert!(img.height() > img.width(), "displays upright (portrait)");

        let out = dir.path().join("out.pdf");
        let ocr = Ocr::new(models_dir(None));
        let stats = make_searchable(
            w,
            &ocr,
            &scan,
            &out,
            false,
            &AtomicBool::new(false),
            &mut |_, _| {},
        )
        .unwrap();
        assert_eq!(stats.pages_recognized, 1);
        let text = w.page_text(&out, 0).unwrap();
        assert!(
            text.contains("Rotated") && text.contains("Scanner"),
            "got {text:?}"
        );
        // Characters of a word run along the display direction (up the unrotated page for
        // /Rotate 90), not across it.
        let boxes = w.char_boxes(&out, 0).unwrap();
        let pos = |c: char| {
            boxes
                .iter()
                .find(|(x, _)| *x == c)
                .map(|(_, b)| b)
                .expect("char")
        };
        let (r, d) = (pos('R'), pos('d'));
        assert!(
            (r[0] - d[0]).abs() < 10.0 && (r[1] - d[1]).abs() > 30.0,
            "R {r:?}, d {d:?}"
        );
        w.release();
    }

    /// Writes `fixtures/generated/scan-sample.pdf`, an image-only "scan" (page 2 stored
    /// sideways with /Rotate) for trying "Make searchable (OCR)" in the app:
    /// `cargo test -- --ignored write_scan_sample`.
    #[test]
    #[ignore = "writes fixtures/generated/scan-sample.pdf"]
    fn write_scan_sample() {
        use super::compose::ComposePage;

        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/generated");
        std::fs::create_dir_all(&root).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let text = dir.path().join("text.pdf");
        let scan = dir.path().join("scan.pdf");
        std::fs::write(&text, minimal_pdf(2, "Quarterly Report Draft")).unwrap();
        worker().rasterize(&text, &scan).unwrap();
        let rotated = rotated_scan(dir.path(), "Rotated Scan Page");
        let page = |source: &Path, page_index| ComposePage {
            source: source.to_path_buf(),
            page_index,
            rotate: 0,
        };
        worker()
            .compose(
                vec![page(&scan, 0), page(&rotated, 0), page(&scan, 1)],
                &root.join("scan-sample.pdf"),
            )
            .unwrap();
        worker().release();
    }

    /// A scan with a little real text on every page (a watermark with the reader's name, a
    /// stamp) still gets recognized, and words that are already text aren't added twice,
    /// even when recognition is forced on an already searchable copy.
    #[test]
    fn ocr_recognizes_watermarked_scans_without_duplicates() {
        use std::sync::atomic::AtomicBool;

        use crate::ocr::{Ocr, OcrWord, models_dir};
        use crate::pdf::ocr_layer::OcrPage;
        use crate::searchable::make_searchable;

        let dir = tempfile::tempdir().unwrap();
        let (text, scan) = (dir.path().join("text.pdf"), dir.path().join("scan.pdf"));
        std::fs::write(&text, minimal_pdf(1, "Quarterly Report Draft")).unwrap();
        let w = worker();
        w.rasterize(&text, &scan).unwrap();
        // Real (invisible) text near the bottom, away from the scanned words; rendered at
        // 612 px wide, so pixels are points.
        let watermarked = dir.path().join("watermarked.pdf");
        let stamp = OcrWord {
            text: "r1170821".into(),
            rect: [72, 760, 250, 780],
        };
        let pages = vec![OcrPage {
            page_index: 0,
            render_width: 612,
            words: vec![stamp],
        }];
        w.add_text_layer(&scan, &watermarked, pages).unwrap();
        assert!(w.page_text(&watermarked, 0).unwrap().contains("r1170821"));

        let ocr = Ocr::new(models_dir(None));
        let run = |source: &Path, dest: &Path, force: bool| {
            make_searchable(
                w,
                &ocr,
                source,
                dest,
                force,
                &AtomicBool::new(false),
                &mut |_, _| {},
            )
            .unwrap()
        };
        let out = dir.path().join("out.pdf");
        let stats = run(&watermarked, &out, false);
        assert_eq!(
            stats.pages_recognized, 1,
            "a watermark doesn't make a scan searchable"
        );
        let text = w.page_text(&out, 0).unwrap();
        assert!(
            text.contains("Quarterly") && text.contains("Report"),
            "got {text:?}"
        );
        assert_eq!(text.matches("r1170821").count(), 1, "got {text:?}");

        // The copy now has a full text layer: forcing recognition again adds nothing new.
        let again = dir.path().join("again.pdf");
        run(&out, &again, true);
        let text = w.page_text(&again, 0).unwrap();
        assert_eq!(text.matches("Quarterly").count(), 1, "got {text:?}");
        w.release();
    }

    /// Writes a sample export for independent validation with pdf.js:
    /// `cargo test -- --ignored write_export_sample && bun scripts/verify-export.ts`.
    #[test]
    #[ignore = "writes fixtures/generated/export-sample.pdf"]
    fn write_export_sample() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/generated");
        std::fs::create_dir_all(&root).unwrap();
        let src = root.join("export-source.pdf");
        std::fs::write(
            &src,
            minimal_pdf_with(2, "Original", 0, "0.5 0 0 0.5 0 0 cm"),
        )
        .unwrap();
        worker()
            .export(
                &src,
                &root.join("export-sample.pdf"),
                sample_annotations(),
                vec![],
            )
            .unwrap();
        worker().release();
    }

    /// `bun run fixtures` then `cargo test -- --ignored probe_generated_fixtures`.
    #[test]
    #[ignore = "needs fixtures/generated (bun run fixtures)"]
    fn probe_generated_fixtures() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/generated");
        let w = worker();
        let mut ok = 0;
        for entry in std::fs::read_dir(root.join("library")).unwrap() {
            let p = entry.unwrap().path();
            w.probe(&p)
                .unwrap_or_else(|e| panic!("{}: {e}", p.display()));
            ok += 1;
        }
        assert!(ok > 0);
        assert_eq!(
            w.probe(&root.join("big-300-pages.pdf")).unwrap().page_count,
            300
        );
        assert_eq!(
            w.probe(&root.join("landscape-rotated.pdf"))
                .unwrap()
                .page_count,
            4
        );
        assert!(w.probe(&root.join("corrupt.pdf")).is_err());
    }
}
