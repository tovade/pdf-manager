//! Page organizing: build a new library document from pages of one or more documents
//! (reorder, rotate, delete pages, merge PDFs). The sources are never modified; their
//! annotations are copied to the matching pages of the new document.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::ops::Deref;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::db::annotations::{self, RawAnnotation};
use crate::db::categories;
use crate::db::documents::{self, DocumentRow};
use crate::db::forms::{self, FormFieldValue, FormValue, FormWidget};
use crate::db::{new_id, now_ms};
use crate::error::{AppError, AppResult};
use crate::paths::Paths;
use crate::pdf::compose::ComposePage;
use crate::pdf::form_fill::FormFill;
use crate::pdf::worker::{PdfProbe, PdfWorker};
use crate::storage::{self, ImportOutcome};

/// One page of the new document: page `page_index` of `document_id`, turned clockwise by
/// `rotate` degrees (a multiple of 90) on top of its current rotation.
#[derive(Debug, Clone, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PageSpec {
    pub document_id: String,
    pub page_index: u32,
    pub rotate: i32,
}

#[derive(Debug, Clone, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ComposeRequest {
    pub pages: Vec<PageSpec>,
    /// Display name for the new document (a free variant is picked if it's taken).
    pub name: String,
    pub category_id: Option<String>,
    /// Delete the source documents after the new one is saved.
    pub delete_sources: bool,
}

#[derive(Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NotDeleted {
    pub name: String,
    pub error: AppError,
}

#[derive(Debug)]
pub struct ComposeOutcome {
    pub document: DocumentRow,
    /// An identical PDF was already in the library (nothing new was created).
    pub already_existed: bool,
    pub deleted_ids: Vec<String>,
    pub not_deleted: Vec<NotDeleted>,
}

/// Writes a PDF made of the given pages. Implemented by the PDFium worker; faked in tests.
pub trait Composer: PdfProbe {
    /// Writes the pages to `dest`. `fills` has each source's saved form values (by path),
    /// used to flatten forms that can't be kept. Returns true if the first source's form
    /// was kept fillable (see `pdf/rearrange.rs`).
    fn compose_pages(
        &self,
        pages: Vec<ComposePage>,
        fills: HashMap<PathBuf, Vec<FormFill>>,
        tmp_dir: &Path,
        dest: &Path,
    ) -> AppResult<bool>;
}

impl Composer for PdfWorker {
    fn compose_pages(
        &self,
        pages: Vec<ComposePage>,
        fills: HashMap<PathBuf, Vec<FormFill>>,
        tmp_dir: &Path,
        dest: &Path,
    ) -> AppResult<bool> {
        self.organize(pages, fills, tmp_dir, dest)
    }
}

/// Saved form values as PDFium fills (signatures are drawings, not field values).
fn fills_of(values: &[FormFieldValue]) -> Vec<FormFill> {
    values
        .iter()
        .filter(|v| !matches!(v.value, FormValue::Signature { .. }))
        .map(|v| FormFill {
            field_name: v.field_name.clone(),
            value: v.value.clone(),
            display: v.display.clone(),
        })
        .collect()
}

/// Builds the new document. `db` locks the writer connection; it's not held while PDFium
/// writes the file.
pub fn compose_document<D: Deref<Target = Connection>>(
    db: impl Fn() -> D,
    paths: &Paths,
    pdf: &dyn Composer,
    request: ComposeRequest,
) -> AppResult<ComposeOutcome> {
    if request.pages.is_empty() {
        return Err(AppError::Internal("Add at least one page.".into()));
    }
    if request.pages.iter().any(|p| p.rotate.rem_euclid(90) != 0) {
        return Err(AppError::Internal(
            "Rotation must be a multiple of 90°.".into(),
        ));
    }

    // Sources in first-use order, validated, with their annotations grouped by page.
    let mut sources: Vec<DocumentRow> = Vec::new();
    let mut source_idx: HashMap<String, usize> = HashMap::new();
    let mut by_page: HashMap<(String, i64), Vec<RawAnnotation>> = HashMap::new();
    let mut form_values: HashMap<String, Vec<FormFieldValue>> = HashMap::new();
    {
        let conn = db();
        if let Some(cat) = &request.category_id
            && !categories::exists(&conn, cat)?
        {
            return Err(AppError::NotFound("Category not found".into()));
        }
        let mut seen = HashSet::new();
        for spec in &request.pages {
            if seen.insert(spec.document_id.clone()) {
                let row = documents::get(&conn, &spec.document_id)?;
                if !row.source_file(paths).is_file() {
                    return Err(AppError::FileMissing(format!(
                        "The file for “{}” is missing.",
                        row.display_name
                    )));
                }
                form_values.insert(row.id.clone(), forms::list(&conn, &row.id)?);
                for a in annotations::list_raw_for_document(&conn, &row.id)? {
                    by_page
                        .entry((a.document_id.clone(), a.page_index))
                        .or_default()
                        .push(a);
                }
                source_idx.insert(row.id.clone(), sources.len());
                sources.push(row);
            }
        }
        for spec in &request.pages {
            let row = source_idx.get(&spec.document_id).map(|&i| &sources[i]);
            if row.is_none_or(|r| i64::from(spec.page_index) >= r.page_count) {
                return Err(AppError::NotFound(format!(
                    "Page {} doesn't exist in “{}”.",
                    spec.page_index + 1,
                    row.map(|r| r.display_name.as_str()).unwrap_or_default()
                )));
            }
        }
    }

    let source_paths: Vec<PathBuf> = sources.iter().map(|r| r.source_file(paths)).collect();
    let pages: Vec<ComposePage> = request
        .pages
        .iter()
        .map(|p| ComposePage {
            source: source_paths[source_idx[&p.document_id]].clone(),
            page_index: p.page_index,
            rotate: p.rotate,
        })
        .collect();

    let name = match request.name.trim() {
        "" => sources[0].display_name.clone(),
        n => n.to_string(),
    };
    // A single-source result is a version of that document (unless it's being replaced).
    let parent = (sources.len() == 1 && !request.delete_sources).then(|| sources[0].id.clone());

    let fills: HashMap<PathBuf, Vec<FormFill>> = sources
        .iter()
        .zip(&source_paths)
        .map(|(r, path)| {
            let values = form_values
                .get(&r.id)
                .map(Vec::as_slice)
                .unwrap_or_default();
            (path.clone(), fills_of(values))
        })
        .collect();
    let tmp = paths.tmp.join(format!("{}.pdf", new_id()));
    let mut kept_form = false;
    let imported = pdf
        .compose_pages(pages, fills, &paths.tmp, &tmp)
        .and_then(|kept| {
            kept_form = kept;
            storage::import_staged_file(
                &db(),
                paths,
                pdf,
                &tmp,
                request.category_id.as_deref(),
                Some(&name),
                parent.as_deref(),
                None,
            )
        });
    let _ = fs::remove_file(&tmp);
    let (document, already_existed) = match imported? {
        ImportOutcome::Imported(row) => (row, false),
        ImportOutcome::Duplicate(row) => (row, true),
    };

    if !already_existed {
        let conn = db();
        let tx = conn.unchecked_transaction()?;
        let now = now_ms();
        for (i, spec) in request.pages.iter().enumerate() {
            let key = (spec.document_id.clone(), i64::from(spec.page_index));
            for a in by_page.get(&key).into_iter().flatten() {
                annotations::insert_raw_if_absent(
                    &tx,
                    &RawAnnotation {
                        id: new_id(),
                        document_id: document.id.clone(),
                        page_index: i as i64,
                        created_at: now,
                        updated_at: now,
                        ..a.clone()
                    },
                )?;
            }
        }
        if kept_form {
            copy_form_values(&tx, &request, &form_values, &document.id)?;
        }
        tx.commit()?;
    }

    let mut deleted_ids = Vec::new();
    let mut not_deleted = Vec::new();
    // Only once the new document really exists (and isn't one of the sources).
    if request.delete_sources && !already_existed {
        for row in &sources {
            match storage::delete_document(&db(), paths, pdf, &row.id) {
                Ok(()) => deleted_ids.push(row.id.clone()),
                Err(error) => not_deleted.push(NotDeleted {
                    name: row.display_name.clone(),
                    error,
                }),
            }
        }
    }
    // The requested name may have been taken by a source at import time ("Report (2)");
    // once the sources are gone, take the name the user asked for (best effort).
    let document = if deleted_ids.is_empty() || document.display_name == name {
        document
    } else {
        storage::rename_document(&db(), paths, pdf, &document.id, &name).unwrap_or(document)
    };

    Ok(ComposeOutcome {
        document,
        already_existed,
        deleted_ids,
        not_deleted,
    })
}

/// The first source's form was kept: copy its saved values to the new document, with each
/// widget moved to where its page went (pages that were left out drop their widgets). Other
/// sources' values were flattened into their pages.
fn copy_form_values(
    conn: &Connection,
    request: &ComposeRequest,
    form_values: &HashMap<String, Vec<FormFieldValue>>,
    new_id: &str,
) -> AppResult<()> {
    let Some(base) = request.pages.first().map(|p| &p.document_id) else {
        return Ok(());
    };
    // Where each of the base's pages ended up (its first use, as in `pdf/rearrange.rs`).
    let mut moved: HashMap<i64, i64> = HashMap::new();
    for (i, p) in request.pages.iter().enumerate() {
        if &p.document_id == base {
            moved.entry(i64::from(p.page_index)).or_insert(i as i64);
        }
    }
    let values: Vec<FormFieldValue> = form_values
        .get(base)
        .into_iter()
        .flatten()
        .map(|v| FormFieldValue {
            widgets: v
                .widgets
                .iter()
                .filter_map(|w| {
                    moved.get(&w.page_index).map(|&page_index| FormWidget {
                        page_index,
                        ..w.clone()
                    })
                })
                .collect(),
            ..v.clone()
        })
        .collect();
    forms::replace_all_in_tx(conn, new_id, &values)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;
    use crate::pdf::worker::ProbeInfo;

    /// Writes a fake PDF listing the composed pages, so identical requests give identical
    /// files (like the real thing) and different ones don't.
    struct FakePdf;
    impl PdfProbe for FakePdf {
        fn probe(&self, _path: &Path) -> AppResult<ProbeInfo> {
            Ok(ProbeInfo { page_count: 2 })
        }
        fn release(&self) {}
    }
    impl Composer for FakePdf {
        fn compose_pages(
            &self,
            pages: Vec<ComposePage>,
            _fills: HashMap<PathBuf, Vec<FormFill>>,
            _tmp_dir: &Path,
            dest: &Path,
        ) -> AppResult<bool> {
            let body: Vec<String> = pages
                .iter()
                .map(|p| format!("{}#{}@{}", p.source.display(), p.page_index, p.rotate))
                .collect();
            fs::write(dest, format!("%PDF-1.7\n{}\n%%EOF", body.join("\n")))?;
            // Pretend a first source named "Form…" has a form that's kept.
            Ok(pages[0].source.to_string_lossy().contains("Form"))
        }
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

    fn add_pdf(lib: &Library, name: &str) -> DocumentRow {
        let src = lib.paths.root.join(format!("{name}.pdf"));
        fs::write(&src, format!("%PDF-1.7\n{name}\n%%EOF")).unwrap();
        let outcome = storage::import_file(&lib.conn, &lib.paths, &FakePdf, &src, None, None, None);
        fs::remove_file(&src).unwrap();
        match outcome.unwrap() {
            ImportOutcome::Imported(row) => row,
            ImportOutcome::Duplicate(_) => panic!("unexpected duplicate"),
        }
    }

    fn annotate(lib: &Library, doc: &str, page: i64, id: &str) {
        annotations::insert_raw_if_absent(
            &lib.conn,
            &RawAnnotation {
                id: id.into(),
                document_id: doc.into(),
                page_index: page,
                kind: "line".into(),
                z_index: 3,
                payload: format!(r##"{{"kind":"line","x1":0,"y1":0,"x2":5,"y2":5,"color":"#ff0000","width":2,"tag":"{id}"}}"##),
                created_at: 1,
                updated_at: 1,
            },
        )
        .unwrap();
    }

    fn page(doc: &DocumentRow, page_index: u32, rotate: i32) -> PageSpec {
        PageSpec {
            document_id: doc.id.clone(),
            page_index,
            rotate,
        }
    }

    fn compose(
        lib: &Library,
        pages: Vec<PageSpec>,
        name: &str,
        delete: bool,
    ) -> AppResult<ComposeOutcome> {
        compose_document(
            || &lib.conn,
            &lib.paths,
            &FakePdf,
            ComposeRequest {
                pages,
                name: name.into(),
                category_id: None,
                delete_sources: delete,
            },
        )
    }

    /// (page_index, payload tag) of a document's annotations, sorted.
    fn placed(lib: &Library, doc: &str) -> Vec<(i64, String)> {
        let mut out: Vec<_> = annotations::list_raw_for_document(&lib.conn, doc)
            .unwrap()
            .into_iter()
            .map(|a| {
                let v: serde_json::Value = serde_json::from_str(&a.payload).unwrap();
                (a.page_index, v["tag"].as_str().unwrap().to_string())
            })
            .collect();
        out.sort();
        out
    }

    #[test]
    fn reorder_copies_annotations_to_the_new_page_positions() {
        let lib = library();
        let doc = add_pdf(&lib, "Report");
        annotate(&lib, &doc.id, 0, "first");
        annotate(&lib, &doc.id, 1, "second");

        let out = compose(
            &lib,
            vec![page(&doc, 1, 90), page(&doc, 0, 0)],
            "Report (organized)",
            false,
        )
        .unwrap();
        assert!(!out.already_existed);
        assert_eq!(out.document.display_name, "Report (organized)");
        assert_eq!(
            out.document.parent_document_id.as_deref(),
            Some(doc.id.as_str())
        );
        assert_eq!(
            placed(&lib, &out.document.id),
            [(0, "second".to_string()), (1, "first".to_string())]
        );
        let copies = annotations::list_raw_for_document(&lib.conn, &out.document.id).unwrap();
        assert!(
            copies.iter().all(|a| a.id != "first" && a.id != "second"),
            "new ids"
        );
        assert!(copies.iter().all(|a| a.z_index == 3));
        assert_eq!(
            placed(&lib, &doc.id).len(),
            2,
            "the source keeps its annotations"
        );
        assert_eq!(fs::read_dir(&lib.paths.tmp).unwrap().count(), 0);
    }

    #[test]
    fn merge_and_delete_sources() {
        let lib = library();
        let a = add_pdf(&lib, "A");
        let b = add_pdf(&lib, "B");
        annotate(&lib, &a.id, 1, "a1");
        annotate(&lib, &b.id, 0, "b0");

        let out = compose(
            &lib,
            vec![page(&b, 0, 0), page(&a, 0, 0), page(&a, 1, 0)],
            "",
            true,
        )
        .unwrap();
        assert_eq!(
            out.document.display_name, "B",
            "defaults to the first source's name"
        );
        assert_eq!(out.document.parent_document_id, None);
        assert_eq!(out.deleted_ids.len(), 2);
        assert!(out.not_deleted.is_empty());
        let left: Vec<_> = documents::list(&lib.conn)
            .unwrap()
            .into_iter()
            .map(|d| d.id)
            .collect();
        assert_eq!(left, std::slice::from_ref(&out.document.id));
        assert!(!lib.paths.document_file(&a.file_name).exists());
        assert_eq!(
            placed(&lib, &out.document.id),
            [(0, "b0".to_string()), (2, "a1".to_string())]
        );
    }

    #[test]
    fn identical_result_is_reported_and_not_duplicated() {
        let lib = library();
        let doc = add_pdf(&lib, "Doc");
        annotate(&lib, &doc.id, 1, "x");
        let first = compose(&lib, vec![page(&doc, 1, 0)], "X", false).unwrap();
        let again = compose(&lib, vec![page(&doc, 1, 0)], "Y", true).unwrap();
        assert!(again.already_existed);
        assert_eq!(again.document.id, first.document.id);
        assert_eq!(
            placed(&lib, &first.document.id).len(),
            1,
            "annotations not copied twice"
        );
        assert!(
            again.deleted_ids.is_empty(),
            "nothing is deleted when nothing new was made"
        );
        assert!(lib.paths.document_file(&doc.file_name).exists());
    }

    fn widget(page_index: i64) -> FormWidget {
        FormWidget {
            page_index,
            rect: [0.0, 0.0, 10.0, 10.0],
            drawing: vec![],
        }
    }

    #[test]
    fn kept_forms_carry_their_values_to_the_new_pages() {
        let lib = library();
        let form = add_pdf(&lib, "Form");
        let plain = add_pdf(&lib, "Plain");
        let value = FormFieldValue {
            field_name: "name".into(),
            value: FormValue::Text {
                value: "Ada".into(),
            },
            display: None,
            widgets: vec![widget(0), widget(1)],
        };
        forms::replace_all(&lib.conn, &form.id, std::slice::from_ref(&value)).unwrap();

        // The form's page 1 comes first and page 0 is dropped: the widget on page 1 moves
        // to page 0, the one on the dropped page goes.
        let out = compose(
            &lib,
            vec![page(&form, 1, 0), page(&plain, 0, 0)],
            "Kept",
            false,
        )
        .unwrap();
        let copied = forms::list(&lib.conn, &out.document.id).unwrap();
        assert_eq!(copied.len(), 1);
        assert_eq!(copied[0].widgets, vec![widget(0)]);
        assert_eq!(copied[0].value, value.value);

        // A form that isn't kept (not the first PDF) is flattened, so nothing is copied.
        let out = compose(
            &lib,
            vec![page(&plain, 1, 0), page(&form, 0, 0)],
            "Flat",
            false,
        )
        .unwrap();
        assert!(forms::list(&lib.conn, &out.document.id).unwrap().is_empty());
    }

    #[test]
    fn invalid_requests_change_nothing() {
        let lib = library();
        let doc = add_pdf(&lib, "Doc");
        assert!(matches!(
            compose(&lib, vec![page(&doc, 2, 0)], "x", false),
            Err(AppError::NotFound(_))
        ));
        assert!(compose(&lib, vec![page(&doc, 0, 45)], "x", false).is_err());
        assert!(compose(&lib, vec![], "x", false).is_err());
        fs::remove_file(lib.paths.document_file(&doc.file_name)).unwrap();
        assert!(matches!(
            compose(&lib, vec![page(&doc, 0, 0)], "x", false),
            Err(AppError::FileMissing(_))
        ));
        assert_eq!(documents::list(&lib.conn).unwrap().len(), 1);
        assert_eq!(fs::read_dir(&lib.paths.tmp).unwrap().count(), 0);
    }

    #[test]
    fn compose_with_mutex_db_does_not_deadlock_when_copying_forms() {
        let lib = library();
        let form = add_pdf(&lib, "LockedForm");
        let value = FormFieldValue {
            field_name: "email".into(),
            value: FormValue::Text {
                value: "a@b.c".into(),
            },
            display: None,
            widgets: vec![widget(0)],
        };
        forms::replace_all(&lib.conn, &form.id, std::slice::from_ref(&value)).unwrap();

        let locked = std::sync::Mutex::new(lib.conn);
        let out = compose_document(
            || locked.lock().expect("no re-entrant lock"),
            &lib.paths,
            &FakePdf,
            ComposeRequest {
                pages: vec![page(&form, 0, 90)],
                name: "LockedForm Copy".into(),
                category_id: None,
                delete_sources: false,
            },
        )
        .unwrap();
        let conn = locked.lock().unwrap();
        let copied = forms::list(&conn, &out.document.id).unwrap();
        assert_eq!(copied.len(), 1);
        assert_eq!(copied[0].value, value.value);
    }
}
