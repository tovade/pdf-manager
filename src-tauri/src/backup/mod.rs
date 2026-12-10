//! Whole-library backups: one zip file holding every document, the categories and the
//! annotations.
//!
//! Layout of a `.pdfshelf-backup` file:
//! - `manifest.json`: format version, app version, counts;
//! - `data.json`: categories, document metadata, raw annotation rows and form values;
//! - `files/<document id>.<extension>`: the documents, stored uncompressed (PDFs and Office
//!   files are already compressed).
//!
//! Restoring **merges** into the current library and never removes or overwrites anything:
//! PDFs already in the library (same content hash) are skipped, categories are matched by id
//! and then by name, and annotations are added only if their id isn't present yet.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Seek, Write};
use std::ops::Deref;
use std::path::Path;

use rusqlite::Connection;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use specta::Type;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::db::annotations::{self, RawAnnotation};
use crate::db::categories::{self, Category};
use crate::db::documents::{self, DocumentRow};
use crate::db::forms::{self, RawFormValue};
use crate::db::{new_id, now_ms};
use crate::error::{AppError, AppResult};
use crate::paths::Paths;
use crate::pdf::worker::PdfProbe;
use crate::storage::format::DocumentFormat;
use crate::storage::{self, ImportOutcome};

/// Bump when the layout changes in a way older versions can't read.
pub const FORMAT: u32 = 1;
pub const EXTENSION: &str = "pdfshelf-backup";
const APP: &str = "PDFShelf";
const MANIFEST: &str = "manifest.json";
const DATA: &str = "data.json";

fn file_entry(document_id: &str, format: DocumentFormat) -> String {
    format!("files/{document_id}.{}", format.extension())
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    app: String,
    format: u32,
    app_version: String,
    schema_version: i64,
    created_at: i64,
    documents: u32,
    categories: u32,
    annotations: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupDocument {
    id: String,
    display_name: String,
    /// BLAKE3 of the bytes stored in the backup (computed while writing it).
    hash: String,
    page_count: i64,
    category_id: Option<String>,
    size_bytes: i64,
    parent_document_id: Option<String>,
    created_at: i64,
    updated_at: i64,
    /// Added with Office documents; older backups only hold PDFs.
    #[serde(default)]
    format: DocumentFormat,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Data {
    categories: Vec<Category>,
    documents: Vec<BackupDocument>,
    annotations: Vec<RawAnnotation>,
    /// Added after the first release of the format; older backups simply have none.
    #[serde(default)]
    form_values: Vec<RawFormValue>,
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BackupProgress {
    pub done: u32,
    pub total: u32,
    pub name: String,
}

/// Something that couldn't be backed up or restored (the rest still was).
#[derive(Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BackupIssue {
    pub name: String,
    pub error: AppError,
}

#[derive(Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BackupReport {
    pub path: String,
    pub documents: u32,
    pub categories: u32,
    pub annotations: u32,
    pub size_bytes: i64,
    pub skipped: Vec<BackupIssue>,
}

#[derive(Debug, Default, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RestoreSummary {
    pub imported: u32,
    pub duplicates: u32,
    pub categories_created: u32,
    pub annotations_added: u32,
    pub failed: Vec<BackupIssue>,
    /// Documents that were already in the library but received annotations or form values
    /// from the backup (the UI reloads them).
    pub updated_document_ids: Vec<String>,
}

/// A consistent copy of the library's metadata, taken in one read transaction.
pub struct Snapshot {
    schema_version: i64,
    categories: Vec<Category>,
    documents: Vec<DocumentRow>,
    annotations: Vec<RawAnnotation>,
    form_values: Vec<RawFormValue>,
}

pub fn snapshot(conn: &Connection) -> AppResult<Snapshot> {
    let tx = conn.unchecked_transaction()?;
    let snapshot = Snapshot {
        schema_version: tx.pragma_query_value(None, "user_version", |r| r.get(0))?,
        categories: categories::list(&tx)?,
        documents: documents::list(&tx)?,
        annotations: annotations::list_all_raw(&tx)?,
        form_values: forms::list_all_raw(&tx)?,
    };
    tx.commit()?;
    Ok(snapshot)
}

const IO_BUF_SIZE: usize = 256 * 1024;

/// Streams `r` into `w` using a caller-owned scratch buffer and returns the BLAKE3 hex digest.
fn copy_hashing(r: &mut impl Read, w: &mut impl Write, buf: &mut [u8]) -> AppResult<String> {
    let mut hasher = blake3::Hasher::new();
    loop {
        let n = r.read(buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        w.write_all(&buf[..n])?;
    }
    Ok(hasher.finalize().to_hex().to_string())
}

/// Writes a backup of `snapshot` to `dest`, through a temp file next to it, so a failed
/// backup never leaves a truncated file behind. PDFs whose file is missing are skipped and
/// reported.
pub fn write_backup(
    paths: &Paths,
    snapshot: Snapshot,
    dest: &Path,
    progress: &mut dyn FnMut(BackupProgress),
) -> AppResult<BackupReport> {
    let dir = dest
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| AppError::Io("Invalid destination folder".into()))?;
    if let (Ok(dir), Ok(root)) = (dir.canonicalize(), paths.root.canonicalize())
        && dir.starts_with(&root)
    {
        return Err(AppError::Io(
            "Choose a folder outside PDFShelf's own data folder.".into(),
        ));
    }
    let tmp = dir.join(format!(".pdfshelf-backup-{}.tmp", new_id()));
    let report = match write_zip(paths, snapshot, &tmp, progress) {
        Ok(report) => report,
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
    };
    storage::place_file(&tmp, dest)?;
    Ok(BackupReport {
        path: dest.to_string_lossy().into_owned(),
        size_bytes: fs::metadata(dest)
            .map(|m| m.len() as i64)
            .unwrap_or_default(),
        ..report
    })
}

fn write_zip(
    paths: &Paths,
    snapshot: Snapshot,
    tmp: &Path,
    progress: &mut dyn FnMut(BackupProgress),
) -> AppResult<BackupReport> {
    let mut zip = ZipWriter::new(BufWriter::with_capacity(IO_BUF_SIZE, File::create(tmp)?));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let total = snapshot.documents.len() as u32;
    let mut docs = Vec::with_capacity(snapshot.documents.len());
    let mut skipped = Vec::new();
    let mut buf = vec![0u8; IO_BUF_SIZE];

    for (i, row) in snapshot.documents.into_iter().enumerate() {
        progress(BackupProgress {
            done: i as u32,
            total,
            name: row.display_name.clone(),
        });
        let mut file = match File::open(paths.document_file(&row.file_name)) {
            Ok(f) => f,
            Err(e) => {
                skipped.push(BackupIssue {
                    name: row.display_name,
                    error: e.into(),
                });
                continue;
            }
        };
        let size = file.metadata()?.len();
        let format = row.format();
        zip.start_file(
            file_entry(&row.id, format),
            stored.large_file(size >= u64::from(u32::MAX)),
        )?;
        let hash = copy_hashing(&mut file, &mut zip, &mut buf)?;
        docs.push(BackupDocument {
            id: row.id,
            display_name: row.display_name,
            hash,
            page_count: row.page_count,
            category_id: row.category_id,
            size_bytes: size as i64,
            parent_document_id: row.parent_document_id,
            created_at: row.created_at,
            updated_at: row.updated_at,
            format,
        });
    }

    let included: HashSet<&str> = docs.iter().map(|d| d.id.as_str()).collect();
    let annotations: Vec<RawAnnotation> = snapshot
        .annotations
        .into_iter()
        .filter(|a| included.contains(a.document_id.as_str()))
        .collect();
    let manifest = Manifest {
        app: APP.into(),
        format: FORMAT,
        app_version: env!("CARGO_PKG_VERSION").into(),
        schema_version: snapshot.schema_version,
        created_at: now_ms(),
        documents: docs.len() as u32,
        categories: snapshot.categories.len() as u32,
        annotations: annotations.len() as u32,
    };
    let form_values: Vec<RawFormValue> = snapshot
        .form_values
        .into_iter()
        .filter(|f| included.contains(f.document_id.as_str()))
        .collect();
    let data = Data {
        categories: snapshot.categories,
        documents: docs,
        annotations,
        form_values,
    };

    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    zip.start_file(DATA, deflated)?;
    serde_json::to_writer(&mut zip, &data)?;
    zip.start_file(MANIFEST, deflated)?;
    serde_json::to_writer_pretty(&mut zip, &manifest)?;
    let mut out = zip.finish()?;
    out.flush()?;
    out.into_inner()
        .map_err(|e| AppError::from(e.into_error()))?
        .sync_all()?;

    progress(BackupProgress {
        done: total,
        total,
        name: String::new(),
    });
    Ok(BackupReport {
        path: String::new(),
        documents: manifest.documents,
        categories: manifest.categories,
        annotations: manifest.annotations,
        size_bytes: 0,
        skipped,
    })
}

fn read_json<T: DeserializeOwned, R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    name: &str,
) -> AppResult<T> {
    let entry = zip
        .by_name(name)
        .map_err(|_| AppError::InvalidBackup("This isn't a PDFShelf backup.".into()))?;
    serde_json::from_reader(BufReader::new(entry))
        .map_err(|e| AppError::InvalidBackup(format!("The backup is damaged ({e}).")))
}

/// Orders documents so a version's parent is restored before it (so its link can be kept).
fn parents_first(docs: &[BackupDocument]) -> Vec<&BackupDocument> {
    let ids: HashSet<&str> = docs.iter().map(|d| d.id.as_str()).collect();
    let mut done: HashSet<&str> = HashSet::new();
    let mut out = Vec::with_capacity(docs.len());
    let mut pending: Vec<&BackupDocument> = docs.iter().collect();
    while !pending.is_empty() {
        let before = pending.len();
        pending.retain(|&doc| {
            let ready = doc
                .parent_document_id
                .as_deref()
                .is_none_or(|p| !ids.contains(p) || done.contains(p));
            if ready {
                done.insert(doc.id.as_str());
                out.push(doc);
            }
            !ready
        });
        if pending.len() == before {
            // A cycle can't happen in a real library; don't loop forever if it does.
            out.append(&mut pending);
        }
    }
    out
}

/// Maps backup category ids to local ones, creating categories that don't exist yet.
fn restore_categories(
    conn: &Connection,
    backup: &[Category],
    summary: &mut RestoreSummary,
) -> AppResult<HashMap<String, String>> {
    let local = categories::list(conn)?;
    let mut by_id: HashMap<String, String> = HashMap::with_capacity(local.len());
    let mut by_name: HashMap<String, String> = HashMap::with_capacity(local.len());
    for l in &local {
        by_id.insert(l.id.clone(), l.id.clone());
        by_name
            .entry(l.name.to_lowercase())
            .or_insert_with(|| l.id.clone());
    }
    let mut map = HashMap::with_capacity(backup.len());
    for c in backup {
        let key = c.name.trim().to_lowercase();
        let existing = by_id.get(&c.id).or_else(|| by_name.get(&key));
        if let Some(local_id) = existing {
            map.insert(c.id.clone(), local_id.clone());
            continue;
        }
        match categories::insert_restored(conn, c) {
            Ok(created) => {
                by_id.insert(created.id.clone(), created.id.clone());
                by_name.entry(key).or_insert_with(|| created.id.clone());
                map.insert(c.id.clone(), created.id);
                summary.categories_created += 1;
            }
            Err(error) => summary.failed.push(BackupIssue {
                name: format!("Category “{}”", c.name),
                error,
            }),
        }
    }
    Ok(map)
}

/// Extracts one PDF, checks it against the recorded hash and imports it. Returns the local
/// document id and whether it was newly imported (false: it was already in the library).
#[allow(clippy::too_many_arguments)]
fn restore_document<D: Deref<Target = Connection>, R: Read + Seek>(
    db: &impl Fn() -> D,
    paths: &Paths,
    probe: &dyn PdfProbe,
    zip: &mut ZipArchive<R>,
    doc: &BackupDocument,
    category_map: &HashMap<String, String>,
    document_map: &HashMap<String, String>,
    buf: &mut [u8],
) -> AppResult<(String, bool)> {
    // If the library already holds this exact content hash, verify the backup entry's
    // integrity without writing a temporary copy to disk or re-probing.
    if let Some(existing) = documents::find_by_hash(&db(), &doc.hash)? {
        let mut entry = zip
            .by_name(&file_entry(&doc.id, doc.format))
            .map_err(|_| AppError::InvalidBackup("The file is missing from the backup.".into()))?;
        let hash = copy_hashing(&mut entry, &mut std::io::sink(), buf)?;
        if hash != doc.hash {
            return Err(AppError::InvalidBackup(
                "The copy in the backup is damaged.".into(),
            ));
        }
        return Ok((existing.id, false));
    }

    // The extension tells the import which format the file is.
    let tmp = paths
        .tmp
        .join(format!("{}.{}", new_id(), doc.format.extension()));
    let result = (|| -> AppResult<(String, bool)> {
        let mut entry = zip
            .by_name(&file_entry(&doc.id, doc.format))
            .map_err(|_| AppError::InvalidBackup("The file is missing from the backup.".into()))?;
        let mut out = BufWriter::with_capacity(IO_BUF_SIZE, File::create(&tmp)?);
        let hash = copy_hashing(&mut entry, &mut out, buf)?;
        out.flush()?;
        drop(out);
        if hash != doc.hash {
            return Err(AppError::InvalidBackup(
                "The copy in the backup is damaged.".into(),
            ));
        }
        let category = doc
            .category_id
            .as_ref()
            .and_then(|c| category_map.get(c))
            .map(String::as_str);
        let parent = doc
            .parent_document_id
            .as_ref()
            .and_then(|p| document_map.get(p))
            .map(String::as_str);
        let conn = db();
        let outcome = storage::import_staged_file(
            &conn,
            paths,
            probe,
            &tmp,
            category,
            Some(&doc.display_name),
            parent,
            Some(hash),
        )?;
        match outcome {
            ImportOutcome::Imported(row) => {
                documents::set_timestamps(&conn, &row.id, doc.created_at, doc.updated_at)?;
                Ok((row.id, true))
            }
            ImportOutcome::Duplicate(row) => Ok((row.id, false)),
        }
    })();
    let _ = fs::remove_file(&tmp);
    result
}

/// Merges a backup into the library. `db` locks the writer connection; it's taken per step
/// so other writes (e.g. annotation autosave) aren't blocked for the whole restore.
pub fn restore_backup<D: Deref<Target = Connection>>(
    db: impl Fn() -> D,
    paths: &Paths,
    probe: &dyn PdfProbe,
    src: &Path,
    progress: &mut dyn FnMut(BackupProgress),
) -> AppResult<RestoreSummary> {
    let mut zip = ZipArchive::new(BufReader::new(File::open(src)?))?;
    let manifest: Manifest = read_json(&mut zip, MANIFEST)?;
    if manifest.app != APP {
        return Err(AppError::InvalidBackup(
            "This isn't a PDFShelf backup.".into(),
        ));
    }
    if manifest.format > FORMAT {
        return Err(AppError::InvalidBackup(
            "This backup was made by a newer version of PDFShelf. Update the app to restore it."
                .into(),
        ));
    }
    let data: Data = read_json(&mut zip, DATA)?;
    let mut summary = RestoreSummary::default();

    let category_map = restore_categories(&db(), &data.categories, &mut summary)?;

    let ordered = parents_first(&data.documents);
    let total = ordered.len() as u32;
    let mut document_map: HashMap<String, String> = HashMap::new();
    let mut existing: HashSet<String> = HashSet::new();
    let mut buf = vec![0u8; IO_BUF_SIZE];
    for (i, doc) in ordered.into_iter().enumerate() {
        progress(BackupProgress {
            done: i as u32,
            total,
            name: doc.display_name.clone(),
        });
        match restore_document(
            &db,
            paths,
            probe,
            &mut zip,
            doc,
            &category_map,
            &document_map,
            &mut buf,
        ) {
            Ok((id, true)) => {
                summary.imported += 1;
                document_map.insert(doc.id.clone(), id);
            }
            Ok((id, false)) => {
                summary.duplicates += 1;
                existing.insert(id.clone());
                document_map.insert(doc.id.clone(), id);
            }
            Err(error) => summary.failed.push(BackupIssue {
                name: doc.display_name.clone(),
                error,
            }),
        }
    }
    progress(BackupProgress {
        done: total,
        total,
        name: String::new(),
    });

    let conn = db();
    let tx = conn.unchecked_transaction()?;
    let mut updated: HashSet<String> = HashSet::new();
    for a in data.annotations {
        let Some(local) = document_map.get(&a.document_id) else {
            continue;
        };
        let row = RawAnnotation {
            document_id: local.clone(),
            ..a
        };
        if annotations::insert_raw_if_absent(&tx, &row)? {
            summary.annotations_added += 1;
            if existing.contains(local) {
                updated.insert(local.clone());
            }
        }
    }
    for f in data.form_values {
        let Some(local) = document_map.get(&f.document_id) else {
            continue;
        };
        let row = RawFormValue {
            document_id: local.clone(),
            ..f
        };
        if forms::insert_raw_if_absent(&tx, &row)? && existing.contains(local) {
            updated.insert(local.clone());
        }
    }
    tx.commit()?;
    summary.updated_document_ids = updated.into_iter().collect();
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::categories::CategoryInput;
    use crate::db::open_in_memory;
    use crate::pdf::worker::ProbeInfo;

    struct FakeProbe;
    impl PdfProbe for FakeProbe {
        fn probe(&self, _path: &Path) -> AppResult<ProbeInfo> {
            Ok(ProbeInfo { page_count: 2 })
        }
        fn release(&self) {}
    }

    struct Library {
        _dir: tempfile::TempDir,
        paths: Paths,
        conn: Connection,
    }

    fn library() -> Library {
        let dir = tempfile::tempdir().unwrap();
        Library {
            paths: Paths::new(dir.path().join("data")).unwrap(),
            conn: open_in_memory().unwrap(),
            _dir: dir,
        }
    }

    fn add_pdf(lib: &Library, name: &str, body: &str, category: Option<&str>) -> DocumentRow {
        let src = lib.paths.root.join(format!("{name}.pdf"));
        fs::write(&src, format!("%PDF-1.7\n{body}\n%%EOF")).unwrap();
        let outcome = storage::import_file(
            &lib.conn, &lib.paths, &FakeProbe, &src, category, None, None,
        );
        fs::remove_file(&src).unwrap();
        match outcome.unwrap() {
            ImportOutcome::Imported(row) => row,
            ImportOutcome::Duplicate(_) => panic!("unexpected duplicate"),
        }
    }

    fn annotate(lib: &Library, doc: &str, id: &str) {
        annotations::insert_raw_if_absent(
            &lib.conn,
            &RawAnnotation {
                id: id.into(),
                document_id: doc.into(),
                page_index: 1,
                kind: "line".into(),
                z_index: 0,
                payload:
                    r##"{"kind":"line","x1":0,"y1":0,"x2":5,"y2":5,"color":"#ff0000","width":2}"##
                        .into(),
                created_at: 1,
                updated_at: 2,
            },
        )
        .unwrap();
    }

    fn category(lib: &Library, name: &str) -> Category {
        categories::create(
            &lib.conn,
            CategoryInput {
                name: name.into(),
                color: None,
                icon: None,
            },
        )
        .unwrap()
    }

    fn backup(lib: &Library, out_dir: &Path) -> (std::path::PathBuf, BackupReport) {
        let dest = out_dir.join(format!("test.{EXTENSION}"));
        let report =
            write_backup(&lib.paths, snapshot(&lib.conn).unwrap(), &dest, &mut |_| {}).unwrap();
        (dest, report)
    }

    fn restore(lib: &Library, src: &Path) -> AppResult<RestoreSummary> {
        restore_backup(|| &lib.conn, &lib.paths, &FakeProbe, src, &mut |_| {})
    }

    /// A library with two categories, a document with a newer version, and annotations.
    fn sample() -> (Library, DocumentRow, DocumentRow) {
        let lib = library();
        let work = category(&lib, "Work");
        category(&lib, "Empty");
        let report = add_pdf(&lib, "Report", "r", Some(&work.id));
        let version = add_pdf(&lib, "Report (annotated)", "v", Some(&work.id));
        lib.conn
            .execute(
                "UPDATE documents SET parent_document_id = ?1 WHERE id = ?2",
                [&report.id, &version.id],
            )
            .unwrap();
        add_pdf(&lib, "Loose", "l", None);
        annotate(&lib, &report.id, "a1");
        annotate(&lib, &report.id, "a2");
        forms::replace_all(
            &lib.conn,
            &report.id,
            &[forms::FormFieldValue {
                field_name: "name".into(),
                value: forms::FormValue::Text {
                    value: "Ada".into(),
                },
                display: None,
                widgets: vec![],
            }],
        )
        .unwrap();
        (lib, report, version)
    }

    #[test]
    fn office_documents_round_trip() {
        let src = library();
        let file = src.paths.root.join("Plan.docx");
        storage::format::tests::write_office(&file, DocumentFormat::Docx, &[]);
        let outcome =
            storage::import_file(&src.conn, &src.paths, &FakeProbe, &file, None, None, None);
        let ImportOutcome::Imported(doc) = outcome.unwrap() else {
            panic!("unexpected duplicate")
        };
        let out = tempfile::tempdir().unwrap();
        let (backup_file, _) = backup(&src, out.path());

        let dst = library();
        let summary = restore(&dst, &backup_file).unwrap();
        assert_eq!(summary.imported, 1);
        let restored = &documents::list(&dst.conn).unwrap()[0];
        assert_eq!(restored.file_name, "Plan.docx");
        assert_eq!(restored.hash, doc.hash);
    }

    #[test]
    fn round_trip_into_an_empty_library() {
        let (src, report, version) = sample();
        let out = tempfile::tempdir().unwrap();
        let (file, written) = backup(&src, out.path());
        assert_eq!(
            (written.documents, written.categories, written.annotations),
            (3, 2, 2)
        );
        assert!(written.skipped.is_empty());
        assert_eq!(
            fs::read_dir(out.path()).unwrap().count(),
            1,
            "no temp file left"
        );

        let dst = library();
        let summary = restore(&dst, &file).unwrap();
        assert_eq!(summary.imported, 3);
        assert_eq!(summary.categories_created, 2);
        assert_eq!(summary.annotations_added, 2);
        assert!(summary.failed.is_empty());

        let cats: Vec<_> = categories::list(&dst.conn).unwrap();
        assert_eq!(
            cats.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(),
            ["Work", "Empty"]
        );
        let docs = documents::list(&dst.conn).unwrap();
        let by_name = |n: &str| docs.iter().find(|d| d.display_name == n).unwrap();
        let r = by_name("Report");
        let v = by_name("Report (annotated)");
        assert_eq!(r.hash, report.hash);
        assert_eq!(r.category_id.as_deref(), Some(cats[0].id.as_str()));
        assert_eq!(v.parent_document_id.as_deref(), Some(r.id.as_str()));
        assert_eq!(v.created_at, version.created_at);
        assert_eq!(by_name("Loose").category_id, None);
        assert_eq!(
            fs::read(dst.paths.document_file(&r.file_name)).unwrap(),
            b"%PDF-1.7\nr\n%%EOF"
        );
        let anns = annotations::list_all_raw(&dst.conn).unwrap();
        assert_eq!(anns.len(), 2);
        assert!(anns.iter().all(|a| a.document_id == r.id));
        let values = forms::list(&dst.conn, &r.id).unwrap();
        assert_eq!(values.len(), 1);
        assert_eq!(values[0].field_name, "name");
    }

    #[test]
    fn restoring_into_the_same_library_changes_nothing() {
        let (lib, _, _) = sample();
        let out = tempfile::tempdir().unwrap();
        let (file, _) = backup(&lib, out.path());
        let summary = restore(&lib, &file).unwrap();
        assert_eq!((summary.imported, summary.duplicates), (0, 3));
        assert_eq!(summary.categories_created, 0);
        assert_eq!(summary.annotations_added, 0);
        assert!(summary.updated_document_ids.is_empty());
        assert_eq!(documents::list(&lib.conn).unwrap().len(), 3);
        assert_eq!(fs::read_dir(&lib.paths.tmp).unwrap().count(), 0);
    }

    #[test]
    fn merge_adds_missing_annotations_and_matches_categories_by_name() {
        let (src, report, _) = sample();
        let out = tempfile::tempdir().unwrap();
        let (file, _) = backup(&src, out.path());

        // Another library already has the same PDF (without annotations), a "work"
        // category with a different id, and a different PDF with a clashing name.
        let dst = library();
        let work = category(&dst, "work");
        let same = add_pdf(&dst, "Renamed", "r", None);
        add_pdf(&dst, "Loose", "something else", None);
        annotate(&dst, &same.id, "local");

        let summary = restore(&dst, &file).unwrap();
        assert_eq!((summary.imported, summary.duplicates), (2, 1));
        assert_eq!(summary.categories_created, 1, "only \"Empty\" is new");
        assert_eq!(summary.annotations_added, 2);
        assert_eq!(summary.updated_document_ids, vec![same.id.clone()]);

        let docs = documents::list(&dst.conn).unwrap();
        let renamed = docs.iter().find(|d| d.id == same.id).unwrap();
        assert_eq!(
            renamed.display_name, "Renamed",
            "existing docs are untouched"
        );
        assert!(docs.iter().any(|d| d.display_name == "Loose (2)"));
        let version = docs
            .iter()
            .find(|d| d.display_name == "Report (annotated)")
            .unwrap();
        assert_eq!(version.category_id.as_deref(), Some(work.id.as_str()));
        assert_eq!(
            version.parent_document_id.as_deref(),
            Some(same.id.as_str())
        );
        assert_eq!(
            annotations::list_all_raw(&dst.conn).unwrap().len(),
            3,
            "local annotation kept, backup ones added"
        );
        let _ = report;
    }

    #[test]
    fn missing_library_files_are_skipped_and_reported() {
        let (lib, report, _) = sample();
        fs::remove_file(lib.paths.document_file(&report.file_name)).unwrap();
        let out = tempfile::tempdir().unwrap();
        let (file, written) = backup(&lib, out.path());
        assert_eq!(written.documents, 2);
        assert_eq!(
            written.annotations, 0,
            "annotations of skipped docs are left out"
        );
        assert_eq!(written.skipped.len(), 1);

        let dst = library();
        let summary = restore(&dst, &file).unwrap();
        assert_eq!(summary.imported, 2);
        let version = documents::list(&dst.conn)
            .unwrap()
            .into_iter()
            .find(|d| d.display_name == "Report (annotated)")
            .unwrap();
        assert_eq!(version.parent_document_id, None);
    }

    /// Rewrites `src` into `dest`, replacing the bytes of entry `name` with `bytes`.
    fn rewrite_entry(src: &Path, dest: &Path, name: &str, bytes: &[u8]) {
        let mut zin = ZipArchive::new(File::open(src).unwrap()).unwrap();
        let mut zout = ZipWriter::new(File::create(dest).unwrap());
        for i in 0..zin.len() {
            let mut entry = zin.by_index(i).unwrap();
            let entry_name = entry.name().unwrap().to_string();
            zout.start_file(entry_name.as_str(), SimpleFileOptions::default())
                .unwrap();
            if entry_name == name {
                zout.write_all(bytes).unwrap();
            } else {
                std::io::copy(&mut entry, &mut zout).unwrap();
            }
        }
        zout.finish().unwrap();
    }

    #[test]
    fn damaged_files_are_reported_and_the_rest_restores() {
        let (src, report, _) = sample();
        let out = tempfile::tempdir().unwrap();
        let (file, _) = backup(&src, out.path());
        let damaged = out.path().join("damaged.zip");
        rewrite_entry(
            &file,
            &damaged,
            &file_entry(&report.id, DocumentFormat::Pdf),
            b"%PDF-1.7\ntampered",
        );

        let dst = library();
        let summary = restore(&dst, &damaged).unwrap();
        assert_eq!(summary.imported, 2);
        assert_eq!(summary.failed.len(), 1);
        assert_eq!(summary.failed[0].name, "Report");
        assert!(matches!(
            summary.failed[0].error,
            AppError::InvalidBackup(_)
        ));
        assert_eq!(summary.annotations_added, 0);
    }

    #[test]
    fn rejects_other_files_and_newer_formats() {
        let lib = library();
        let out = tempfile::tempdir().unwrap();
        let not_zip = out.path().join("x.pdfshelf-backup");
        fs::write(&not_zip, "hello").unwrap();
        assert!(matches!(
            restore(&lib, &not_zip),
            Err(AppError::InvalidBackup(_))
        ));

        let (file, _) = backup(&lib, out.path());
        let newer = out.path().join("newer.zip");
        let manifest = format!(
            r#"{{"app":"PDFShelf","format":{},"appVersion":"9","schemaVersion":9,"createdAt":0,"documents":0,"categories":0,"annotations":0}}"#,
            FORMAT + 1
        );
        rewrite_entry(&file, &newer, MANIFEST, manifest.as_bytes());
        assert!(matches!(
            restore(&lib, &newer),
            Err(AppError::InvalidBackup(_))
        ));
    }

    #[test]
    fn refuses_to_write_inside_the_data_folder() {
        let lib = library();
        let dest = lib.paths.root.join("b.pdfshelf-backup");
        let result = write_backup(&lib.paths, snapshot(&lib.conn).unwrap(), &dest, &mut |_| {});
        assert!(result.is_err());
        assert!(!dest.exists());
    }
}
