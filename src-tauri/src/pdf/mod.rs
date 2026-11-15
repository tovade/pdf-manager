pub mod export;
pub mod thumbs;
pub mod worker;

#[cfg(test)]
pub mod test_pdf;

use std::path::PathBuf;

use pdfium_render::prelude::Pdfium;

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
        w.export(&src, &out, sample_annotations()).unwrap();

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
        w.export(&rotated_src, &rotated_out, vec![red_square(0)])
            .unwrap();
        assert!(is_red(pixel_at(&rotated_out, 0, 792.0, 175.0, 175.0)));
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
            .export(&src, &root.join("export-sample.pdf"), sample_annotations())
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
