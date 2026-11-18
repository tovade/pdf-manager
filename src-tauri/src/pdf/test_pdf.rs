//! Tiny hand-written PDF generator for tests (valid xref, Helvetica text).

pub fn minimal_pdf(pages: usize, label: &str) -> Vec<u8> {
    minimal_pdf_with(pages, label, 0, "")
}

/// Like [`minimal_pdf`] with a page /Rotate and extra content operators appended to every
/// page (e.g. an unbalanced `cm` to test that added content isn't affected by it).
pub fn minimal_pdf_with(pages: usize, label: &str, rotate: i32, extra_ops: &str) -> Vec<u8> {
    let mut objects: Vec<String> = Vec::new();
    // 1: catalog, 2: pages, 3: font, then (page, content) pairs.
    let kids: Vec<String> = (0..pages).map(|i| format!("{} 0 R", 4 + i * 2)).collect();
    objects.push("<< /Type /Catalog /Pages 2 0 R >>".into());
    objects.push(format!(
        "<< /Type /Pages /Kids [{}] /Count {pages} >>",
        kids.join(" ")
    ));
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".into());
    for i in 0..pages {
        let content = format!(
            "BT /F1 24 Tf 72 720 Td ({label} - page {}) Tj ET 0 0 1 RG 4 w 72 600 m 540 600 l S {extra_ops}",
            i + 1
        );
        objects.push(format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate {rotate} /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>",
            5 + i * 2
        ));
        objects.push(format!(
            "<< /Length {} >>\nstream\n{content}\nendstream",
            content.len()
        ));
    }
    let mut out = b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n".to_vec();
    let mut offsets = Vec::new();
    for (i, obj) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n{obj}\nendobj\n", i + 1).as_bytes());
    }
    let xref = out.len();
    out.extend_from_slice(
        format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes(),
    );
    for off in offsets {
        out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            objects.len() + 1
        )
        .as_bytes(),
    );
    out
}

/// Serializes numbered objects (1-based, object 1 is the catalog) with a valid xref table.
fn assemble(objects: &[String]) -> Vec<u8> {
    let mut out = b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n".to_vec();
    let mut offsets = Vec::new();
    for (i, obj) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n{obj}\nendobj\n", i + 1).as_bytes());
    }
    let xref = out.len();
    out.extend_from_slice(
        format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes(),
    );
    for off in offsets {
        out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            objects.len() + 1
        )
        .as_bytes(),
    );
    out
}

fn stream(dict: &str, content: &str) -> String {
    format!(
        "<< {dict} /Length {} >>\nstream\n{content}\nendstream",
        content.len()
    )
}

/// One Letter page with two text-field widgets whose appearances are solid squares:
/// "filled" (blue) at [100 600 300 630] and "untouched" (green) at [100 500 140 540].
pub fn form_pdf() -> Vec<u8> {
    let widget = |name: &str, rect: &str, ap: usize| {
        format!(
            "<< /Type /Annot /Subtype /Widget /FT /Tx /T ({name}) /Rect [{rect}] /F 4 /P 3 0 R /AP << /N {ap} 0 R >> >>"
        )
    };
    assemble(&[
        "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R 7 0 R] >> >>".into(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".into(),
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Annots [5 0 R 7 0 R] >>"
            .into(),
        stream("", ""),
        widget("filled", "100 600 300 630", 6),
        stream(
            "/Type /XObject /Subtype /Form /BBox [0 0 200 30]",
            "0 0 1 rg 0 0 200 30 re f",
        ),
        widget("untouched", "100 500 140 540", 8),
        stream(
            "/Type /XObject /Subtype /Form /BBox [0 0 40 40]",
            "0 1 0 rg 0 0 40 40 re f",
        ),
    ])
}

/// A real AcroForm on one Letter page (like `bun run fixtures`' form.pdf): text field
/// "name" (Helvetica 11) at [200 690 450 712], checkbox "agree" (/Yes) at [200 550 214 564],
/// radio group "size" with buttons S/M/L at x = 200/260/320, y 500..514, and combo box
/// "country" (fr/de/nl) at [200 440 400 462].
pub fn fillable_form_pdf() -> Vec<u8> {
    let widget = |extra: &str| format!("<< /Type /Annot /Subtype /Widget /F 4 /P 4 0 R {extra} >>");
    let radio = |i: usize, name: &str| {
        widget(&format!(
            "/Parent 10 0 R /Rect [{} 500 {} 514] /AS /Off /AP << /N << /{name} 14 0 R /Off 15 0 R >> >>",
            200 + i * 60,
            214 + i * 60
        ))
    };
    let square = "/Type /XObject /Subtype /Form /BBox [0 0 14 14]";
    assemble(&[
        "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R 7 0 R 10 0 R 16 0 R] /DA (/Helv 0 Tf 0 g) /DR << /Font << /Helv 3 0 R >> >> >> >>".into(),
        "<< /Type /Pages /Kids [4 0 R] /Count 1 >>".into(),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Name /Helv /Encoding /WinAnsiEncoding >>".into(),
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R /Annots [6 0 R 7 0 R 11 0 R 12 0 R 13 0 R 16 0 R] >>".into(),
        stream("", "BT /F1 18 Tf 72 740 Td (Form test) Tj ET"),
        widget("/FT /Tx /T (name) /Rect [200 690 450 712] /DA (/Helv 11 Tf 0 g)"),
        widget("/FT /Btn /T (agree) /Rect [200 550 214 564] /V /Off /AS /Off /AP << /N << /Yes 8 0 R /Off 9 0 R >> >>"),
        stream(square, "0 G 1 w 0.5 0.5 13 13 re S 2 w 3 7 m 6 4 l 11 11 l S"),
        stream(square, "0 G 1 w 0.5 0.5 13 13 re S"),
        "<< /FT /Btn /Ff 49152 /T (size) /V /Off /Kids [11 0 R 12 0 R 13 0 R] >>".into(),
        radio(0, "S"),
        radio(1, "M"),
        radio(2, "L"),
        stream(square, "0 G 1 w 0.5 0.5 13 13 re S 0 g 4 4 6 6 re f"),
        stream(square, "0 G 1 w 0.5 0.5 13 13 re S"),
        widget("/FT /Ch /Ff 131072 /T (country) /Rect [200 440 400 462] /DA (/Helv 11 Tf 0 g) /Opt [[(fr) (France)] [(de) (Germany)] [(nl) (Netherlands)]]"),
    ])
}
