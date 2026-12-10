use std::collections::HashSet;
use std::ffi::OsString;
use std::path::PathBuf;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use specta::Type;

use super::now_ms;
use crate::error::{AppError, AppResult};
use crate::paths::Paths;
use crate::storage::format::DocumentFormat;

/// A row of the `documents` table.
#[derive(Debug, Clone, PartialEq)]
pub struct DocumentRow {
    pub id: String,
    pub display_name: String,
    pub file_name: String,
    pub name_key: String,
    pub hash: String,
    pub page_count: i64,
    pub category_id: Option<String>,
    pub size_bytes: i64,
    pub parent_document_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    /// Set for a PDF opened from outside the library (not part of the collection). Its file
    /// stays where it is, and `name_key`/`hash` hold sentinels so they never collide with
    /// library documents; the real content hash is in `external_hash`.
    pub external_path: Option<String>,
    pub external_hash: Option<String>,
}

/// Document as seen by the frontend.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub id: String,
    pub display_name: String,
    pub file_name: String,
    pub hash: String,
    pub page_count: i64,
    pub category_id: Option<String>,
    pub size_bytes: i64,
    pub parent_document_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    /// Absolute path of the stored file (used for the asset protocol and "reveal").
    pub path: String,
    /// True if the file is no longer on disk.
    pub missing: bool,
    /// Opened from outside the library: not in the collection until saved to it.
    pub external: bool,
    /// Only PDFs open in the viewer; other formats open in the system's default app.
    pub format: DocumentFormat,
}

impl DocumentRow {
    /// The file to read this document from: the library copy, or the external file.
    pub fn source_file(&self, paths: &Paths) -> PathBuf {
        match &self.external_path {
            Some(path) => PathBuf::from(path),
            None => paths.document_file(&self.file_name),
        }
    }

    /// Hash of the file's content (thumbnails are cached by it).
    pub fn content_hash(&self) -> &str {
        self.external_hash.as_deref().unwrap_or(&self.hash)
    }

    pub fn format(&self) -> DocumentFormat {
        DocumentFormat::from_file_name(&self.file_name)
    }

    pub fn is_external(&self) -> bool {
        self.external_path.is_some()
    }

    pub fn into_dto(self, paths: &Paths) -> Document {
        let file = self.source_file(paths);
        let missing = !file.is_file();
        self.into_dto_with_missing(file, missing)
    }

    fn into_dto_with_missing(self, file: PathBuf, missing: bool) -> Document {
        Document {
            missing,
            path: file.to_string_lossy().into_owned(),
            external: self.is_external(),
            format: self.format(),
            hash: self.content_hash().to_string(),
            id: self.id,
            display_name: self.display_name,
            file_name: self.file_name,
            page_count: self.page_count,
            category_id: self.category_id,
            size_bytes: self.size_bytes,
            parent_document_id: self.parent_document_id,
            created_at: self.created_at,
            updated_at: self.updated_at,
        }
    }
}

/// Converts a batch of library document rows to DTOs using a single directory scan of
/// `paths.library` instead of issuing N individual `stat` syscalls. Entries not matching
/// an exact regular file name fall back to `file.is_file()` (preserving symlink and
/// case-insensitive filesystem semantics).
pub fn into_dtos(rows: Vec<DocumentRow>, paths: &Paths) -> Vec<Document> {
    let existing: HashSet<OsString> = std::fs::read_dir(&paths.library)
        .ok()
        .map(|entries| {
            entries
                .flatten()
                .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
                .map(|e| e.file_name())
                .collect()
        })
        .unwrap_or_default();
    rows.into_iter()
        .map(|r| {
            let file = r.source_file(paths);
            let missing =
                if !r.is_external() && existing.contains(std::ffi::OsStr::new(&r.file_name)) {
                    false
                } else {
                    !file.is_file()
                };
            r.into_dto_with_missing(file, missing)
        })
        .collect()
}

macro_rules! doc_columns {
    () => {
        "id, display_name, file_name, name_key, hash, page_count, category_id, \
         size_bytes, parent_document_id, created_at, updated_at, external_path, external_hash"
    };
}

fn row_to_document(r: &rusqlite::Row<'_>) -> rusqlite::Result<DocumentRow> {
    Ok(DocumentRow {
        id: r.get(0)?,
        display_name: r.get(1)?,
        file_name: r.get(2)?,
        name_key: r.get(3)?,
        hash: r.get(4)?,
        page_count: r.get(5)?,
        category_id: r.get(6)?,
        size_bytes: r.get(7)?,
        parent_document_id: r.get(8)?,
        created_at: r.get(9)?,
        updated_at: r.get(10)?,
        external_path: r.get(11)?,
        external_hash: r.get(12)?,
    })
}

pub fn list(conn: &Connection) -> AppResult<Vec<DocumentRow>> {
    let mut stmt = conn.prepare_cached(concat!(
        "SELECT ",
        doc_columns!(),
        " FROM documents WHERE external_path IS NULL ORDER BY display_name COLLATE NOCASE"
    ))?;
    let rows = stmt.query_map([], row_to_document)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<DocumentRow> {
    let mut stmt = conn.prepare_cached(concat!(
        "SELECT ",
        doc_columns!(),
        " FROM documents WHERE id = ?1"
    ))?;
    stmt.query_row([id], row_to_document)
        .optional()?
        .ok_or_else(|| AppError::NotFound("Document not found".into()))
}

pub fn exists(conn: &Connection, id: &str) -> AppResult<bool> {
    let mut stmt = conn.prepare_cached("SELECT EXISTS(SELECT 1 FROM documents WHERE id = ?1)")?;
    Ok(stmt.query_row([id], |r| r.get(0))?)
}

pub fn find_by_hash(conn: &Connection, hash: &str) -> AppResult<Option<DocumentRow>> {
    let mut stmt = conn.prepare_cached(concat!(
        "SELECT ",
        doc_columns!(),
        " FROM documents WHERE hash = ?1"
    ))?;
    Ok(stmt.query_row([hash], row_to_document).optional()?)
}

pub fn name_key_taken(
    conn: &Connection,
    name_key: &str,
    exclude_id: Option<&str>,
) -> AppResult<bool> {
    let mut stmt = conn.prepare_cached(
        "SELECT EXISTS(SELECT 1 FROM documents WHERE name_key = ?1 AND id IS NOT ?2)",
    )?;
    Ok(stmt.query_row(params![name_key, exclude_id], |r| r.get(0))?)
}

pub fn insert(conn: &Connection, row: &DocumentRow) -> AppResult<()> {
    let mut stmt = conn.prepare_cached(concat!(
        "INSERT INTO documents (",
        doc_columns!(),
        ") VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)"
    ))?;
    stmt.execute(params![
        row.id,
        row.display_name,
        row.file_name,
        row.name_key,
        row.hash,
        row.page_count,
        row.category_id,
        row.size_bytes,
        row.parent_document_id,
        row.created_at,
        row.updated_at,
        row.external_path,
        row.external_hash
    ])?;
    Ok(())
}

pub fn update_name(
    conn: &Connection,
    id: &str,
    display_name: &str,
    file_name: &str,
    name_key: &str,
) -> AppResult<()> {
    let mut stmt = conn.prepare_cached(
        "UPDATE documents SET display_name = ?2, file_name = ?3, name_key = ?4, updated_at = ?5 WHERE id = ?1",
    )?;
    let changed = stmt.execute(params![id, display_name, file_name, name_key, now_ms()])?;
    if changed == 0 {
        return Err(AppError::NotFound("Document not found".into()));
    }
    Ok(())
}

pub fn set_category(
    conn: &mut Connection,
    ids: &[String],
    category_id: Option<&str>,
) -> AppResult<()> {
    let tx = conn.transaction()?;
    let now = now_ms();
    {
        let mut stmt = tx.prepare_cached(
            "UPDATE documents SET category_id = ?2, updated_at = ?3 WHERE id = ?1",
        )?;
        for id in ids {
            stmt.execute(params![id, category_id, now])?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// Restores the original timestamps of a document recreated from a backup.
pub fn set_timestamps(
    conn: &Connection,
    id: &str,
    created_at: i64,
    updated_at: i64,
) -> AppResult<()> {
    let mut stmt =
        conn.prepare_cached("UPDATE documents SET created_at = ?2, updated_at = ?3 WHERE id = ?1")?;
    stmt.execute(params![id, created_at, updated_at])?;
    Ok(())
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    let mut stmt = conn.prepare_cached("DELETE FROM documents WHERE id = ?1")?;
    stmt.execute([id])?;
    Ok(())
}

pub fn delete_many(conn: &mut Connection, ids: &[String]) -> AppResult<()> {
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare_cached("DELETE FROM documents WHERE id = ?1")?;
        for id in ids {
            stmt.execute([id])?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// Sentinel `name_key`/`hash` values for an external document (they can never match a real
/// name key, which starts with a printable character, or a BLAKE3 hex digest).
pub fn external_sentinels(id: &str) -> (String, String) {
    (format!("\u{1}ext:{id}"), format!("ext:{id}"))
}

/// External documents currently open (not part of the library).
pub fn list_external(conn: &Connection) -> AppResult<Vec<DocumentRow>> {
    let mut stmt = conn.prepare_cached(concat!(
        "SELECT ",
        doc_columns!(),
        " FROM documents WHERE external_path IS NOT NULL ORDER BY created_at"
    ))?;
    let rows = stmt.query_map([], row_to_document)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn find_external_by_path(conn: &Connection, path: &str) -> AppResult<Option<DocumentRow>> {
    let mut stmt = conn.prepare_cached(concat!(
        "SELECT ",
        doc_columns!(),
        " FROM documents WHERE external_path = ?1"
    ))?;
    Ok(stmt.query_row([path], row_to_document).optional()?)
}

/// Updates an external document after its file changed on disk.
pub fn refresh_external(
    conn: &Connection,
    id: &str,
    hash: &str,
    page_count: i64,
    size_bytes: i64,
) -> AppResult<()> {
    conn.execute(
        "UPDATE documents SET external_hash = ?2, page_count = ?3, size_bytes = ?4, updated_at = ?5 \
         WHERE id = ?1 AND external_path IS NOT NULL",
        params![id, hash, page_count, size_bytes, now_ms()],
    )?;
    Ok(())
}

/// Turns an external document into a library document stored as `file_name`.
pub fn adopt_external(
    conn: &Connection,
    id: &str,
    display_name: &str,
    file_name: &str,
    name_key: &str,
    category_id: Option<&str>,
) -> AppResult<()> {
    let changed = conn.execute(
        "UPDATE documents SET display_name = ?2, file_name = ?3, name_key = ?4, \
         hash = external_hash, category_id = ?5, external_path = NULL, external_hash = NULL, \
         updated_at = ?6 WHERE id = ?1 AND external_path IS NOT NULL",
        params![id, display_name, file_name, name_key, category_id, now_ms()],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("Document not found".into()));
    }
    Ok(())
}

/// Removes every external document (their annotations and form values cascade).
pub fn delete_externals(conn: &Connection) -> AppResult<usize> {
    Ok(conn.execute("DELETE FROM documents WHERE external_path IS NOT NULL", [])?)
}
