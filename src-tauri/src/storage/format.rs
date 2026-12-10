//! File formats the library can hold. A document's format is the extension of its file name,
//! so it needs no column of its own. PDFs get the full feature set; Office documents (Word,
//! PowerPoint, Excel) are stored and organized like any other document and open in the
//! system's default app.

use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

use serde::{Deserialize, Serialize};
use specta::Type;
use zip::ZipArchive;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum DocumentFormat {
    #[default]
    Pdf,
    Docx,
    Pptx,
    Xlsx,
}

impl DocumentFormat {
    pub const ALL: [DocumentFormat; 4] = [Self::Pdf, Self::Docx, Self::Pptx, Self::Xlsx];

    /// Lowercase extension, without the dot.
    pub fn extension(self) -> &'static str {
        match self {
            Self::Pdf => "pdf",
            Self::Docx => "docx",
            Self::Pptx => "pptx",
            Self::Xlsx => "xlsx",
        }
    }

    /// The format matching a path's extension (any case), if it's one we support.
    pub fn from_path(path: &Path) -> Option<Self> {
        let ext = path.extension()?.to_str()?;
        Self::ALL
            .into_iter()
            .find(|f| f.extension().eq_ignore_ascii_case(ext))
    }

    /// Format of a stored document from its file name (library files always carry one of
    /// our extensions; anything else is treated as a PDF, as before this existed).
    pub fn from_file_name(file_name: &str) -> Self {
        Self::from_path(Path::new(file_name)).unwrap_or_default()
    }

    fn label(self) -> &'static str {
        match self {
            Self::Pdf => "PDF",
            Self::Docx => "Word document",
            Self::Pptx => "PowerPoint presentation",
            Self::Xlsx => "Excel workbook",
        }
    }

    /// The part every valid file of this Office format contains.
    fn main_part(self) -> &'static str {
        match self {
            Self::Pdf => "",
            Self::Docx => "word/document.xml",
            Self::Pptx => "ppt/presentation.xml",
            Self::Xlsx => "xl/workbook.xml",
        }
    }
}

/// Upper bound for metadata parts we read into memory (guards against zip bombs).
const MAX_PART_BYTES: u64 = 4 << 20;

/// OLE compound file signature: what Office writes for password-protected (encrypted)
/// documents, whatever their extension.
const OLE_MAGIC: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

fn invalid(format: DocumentFormat) -> AppError {
    AppError::InvalidPdf(format!("Not a valid {}", format.label()))
}

fn open_office(path: &Path, format: DocumentFormat) -> AppResult<ZipArchive<BufReader<File>>> {
    let mut magic = [0u8; 8];
    let mut file = File::open(path)?;
    let n = file.read(&mut magic)?;
    if n == magic.len() && magic == OLE_MAGIC {
        return Err(AppError::PasswordProtected(format!(
            "This {} is password-protected",
            format.label()
        )));
    }
    if !magic.starts_with(b"PK") {
        return Err(invalid(format));
    }
    file.seek(SeekFrom::Start(0))?;
    let zip = ZipArchive::new(BufReader::new(file)).map_err(|_| invalid(format))?;
    if zip.index_for_name(format.main_part()).is_none() {
        return Err(invalid(format));
    }
    Ok(zip)
}

fn read_part(zip: &mut ZipArchive<BufReader<File>>, name: &str) -> Option<Vec<u8>> {
    let entry = zip.by_name(name).ok()?;
    let cap = entry.size().min(MAX_PART_BYTES) as usize;
    let mut buf = Vec::with_capacity(cap);
    entry.take(MAX_PART_BYTES).read_to_end(&mut buf).ok()?;
    Some(buf)
}

fn is_numbered_part(name: &str, dir: &str, prefix: &str) -> bool {
    name.strip_prefix(dir)
        .and_then(|n| n.strip_prefix(prefix))
        .and_then(|n| n.strip_suffix(".xml"))
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// Number of entries named `<dir><prefix><n>.xml`.
fn count_parts(zip: &ZipArchive<BufReader<File>>, dir: &str, prefix: &str) -> u32 {
    zip.file_names()
        .filter(|n| n.as_deref().is_ok_and(|s| is_numbered_part(s, dir, prefix)))
        .count() as u32
}

/// Integer value of the first `<tag>…</tag>` in `xml`.
fn xml_number(xml: &str, tag: &str) -> Option<u32> {
    let open = format!("<{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = start + xml[start..].find('<')?;
    xml[start..end].trim().parse().ok()
}

/// Checks that `path` is a readable Office file of `format` and returns its page count:
/// slides for PowerPoint, sheets for Excel, and for Word the page count it saved last time
/// (0 when unknown, since only Word itself can lay the document out).
pub fn probe_office(path: &Path, format: DocumentFormat) -> AppResult<u32> {
    let mut zip = open_office(path, format)?;
    Ok(match format {
        DocumentFormat::Pdf => 0,
        DocumentFormat::Pptx => count_parts(&zip, "ppt/slides/", "slide"),
        DocumentFormat::Xlsx => zip
            .file_names()
            .filter(|n| {
                n.as_deref().is_ok_and(|s| {
                    is_numbered_part(s, "xl/worksheets/", "sheet")
                        || is_numbered_part(s, "xl/chartsheets/", "sheet")
                })
            })
            .count() as u32,
        DocumentFormat::Docx => read_part(&mut zip, "docProps/app.xml")
            .and_then(|xml| xml_number(&String::from_utf8_lossy(&xml), "Pages"))
            .unwrap_or(0),
    })
}

/// The preview image Office embeds when it saves a file (PowerPoint does by default, Word
/// and Excel only when asked to), with its MIME type.
pub fn office_thumbnail(path: &Path, format: DocumentFormat) -> AppResult<(Vec<u8>, &'static str)> {
    let mut zip = open_office(path, format)?;
    for (name, mime) in [
        ("docProps/thumbnail.jpeg", "image/jpeg"),
        ("docProps/thumbnail.jpg", "image/jpeg"),
        ("docProps/thumbnail.png", "image/png"),
    ] {
        if let Some(bytes) = read_part(&mut zip, name) {
            return Ok((bytes, mime));
        }
    }
    Err(AppError::NotFound("No preview image".into()))
}

#[cfg(test)]
pub mod tests {
    use std::io::Write;

    use zip::ZipWriter;
    use zip::write::SimpleFileOptions;

    use super::*;

    /// Writes a minimal Office file of `format` containing the given extra parts.
    pub fn write_office(path: &Path, format: DocumentFormat, parts: &[(&str, &[u8])]) {
        let mut zip = ZipWriter::new(File::create(path).unwrap());
        let opts = SimpleFileOptions::default();
        zip.start_file("[Content_Types].xml", opts).unwrap();
        zip.start_file(format.main_part(), opts).unwrap();
        zip.write_all(b"<x/>").unwrap();
        for (name, bytes) in parts {
            zip.start_file(*name, opts).unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn format_from_extension() {
        assert_eq!(
            DocumentFormat::from_path(Path::new("a/Deck.PPTX")),
            Some(DocumentFormat::Pptx)
        );
        assert_eq!(DocumentFormat::from_path(Path::new("notes.txt")), None);
        assert_eq!(
            DocumentFormat::from_file_name("Report.pdf"),
            DocumentFormat::Pdf
        );
        assert_eq!(
            DocumentFormat::from_file_name("Budget.xlsx"),
            DocumentFormat::Xlsx
        );
    }

    #[test]
    fn counts_slides_sheets_and_pages() {
        let dir = tempfile::tempdir().unwrap();
        let deck = dir.path().join("d.pptx");
        write_office(
            &deck,
            DocumentFormat::Pptx,
            &[
                ("ppt/slides/slide1.xml", b"<s/>"),
                ("ppt/slides/slide2.xml", b"<s/>"),
                ("ppt/slides/_rels/slide1.xml.rels", b"<r/>"),
            ],
        );
        assert_eq!(probe_office(&deck, DocumentFormat::Pptx).unwrap(), 2);

        let book = dir.path().join("b.xlsx");
        write_office(
            &book,
            DocumentFormat::Xlsx,
            &[("xl/worksheets/sheet1.xml", b"<s/>")],
        );
        assert_eq!(probe_office(&book, DocumentFormat::Xlsx).unwrap(), 1);

        let doc = dir.path().join("w.docx");
        write_office(
            &doc,
            DocumentFormat::Docx,
            &[(
                "docProps/app.xml",
                b"<Properties><Pages>7</Pages></Properties>",
            )],
        );
        assert_eq!(probe_office(&doc, DocumentFormat::Docx).unwrap(), 7);
        let bare = dir.path().join("bare.docx");
        write_office(&bare, DocumentFormat::Docx, &[]);
        assert_eq!(probe_office(&bare, DocumentFormat::Docx).unwrap(), 0);
    }

    #[test]
    fn rejects_wrong_or_encrypted_files() {
        let dir = tempfile::tempdir().unwrap();
        let text = dir.path().join("t.docx");
        std::fs::write(&text, "hello").unwrap();
        assert!(matches!(
            probe_office(&text, DocumentFormat::Docx),
            Err(AppError::InvalidPdf(_))
        ));
        // A Word file renamed to .pptx lacks the presentation part.
        let word = dir.path().join("w.pptx");
        write_office(&word, DocumentFormat::Docx, &[]);
        assert!(probe_office(&word, DocumentFormat::Pptx).is_err());

        let locked = dir.path().join("l.xlsx");
        let mut bytes = OLE_MAGIC.to_vec();
        bytes.extend_from_slice(&[0; 64]);
        std::fs::write(&locked, bytes).unwrap();
        assert!(matches!(
            probe_office(&locked, DocumentFormat::Xlsx),
            Err(AppError::PasswordProtected(_))
        ));
    }

    #[test]
    fn reads_the_embedded_thumbnail() {
        let dir = tempfile::tempdir().unwrap();
        let deck = dir.path().join("d.pptx");
        write_office(
            &deck,
            DocumentFormat::Pptx,
            &[("docProps/thumbnail.jpeg", b"jpg")],
        );
        let (bytes, mime) = office_thumbnail(&deck, DocumentFormat::Pptx).unwrap();
        assert_eq!((bytes.as_slice(), mime), (b"jpg".as_slice(), "image/jpeg"));
        let bare = dir.path().join("b.docx");
        write_office(&bare, DocumentFormat::Docx, &[]);
        assert!(matches!(
            office_thumbnail(&bare, DocumentFormat::Docx),
            Err(AppError::NotFound(_))
        ));
    }
}
