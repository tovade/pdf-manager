use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use specta::Type;

use super::now_ms;
use crate::error::{AppError, AppResult};
use crate::paths::Paths;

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
}

impl DocumentRow {
    pub fn into_dto(self, paths: &Paths) -> Document {
        let file = paths.document_file(&self.file_name);
        Document {
            missing: !file.is_file(),
            path: file.to_string_lossy().into_owned(),
            id: self.id,
            display_name: self.display_name,
            file_name: self.file_name,
            hash: self.hash,
            page_count: self.page_count,
            category_id: self.category_id,
            size_bytes: self.size_bytes,
            parent_document_id: self.parent_document_id,
            created_at: self.created_at,
            updated_at: self.updated_at,
        }
    }
}

const COLUMNS: &str = "id, display_name, file_name, name_key, hash, page_count, category_id, \
                       size_bytes, parent_document_id, created_at, updated_at";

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
    })
}

pub fn list(conn: &Connection) -> AppResult<Vec<DocumentRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM documents ORDER BY display_name COLLATE NOCASE"
    ))?;
    let rows = stmt.query_map([], row_to_document)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<DocumentRow> {
    conn.query_row(
        &format!("SELECT {COLUMNS} FROM documents WHERE id = ?1"),
        [id],
        row_to_document,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound("Document not found".into()))
}

pub fn find_by_hash(conn: &Connection, hash: &str) -> AppResult<Option<DocumentRow>> {
    Ok(conn
        .query_row(
            &format!("SELECT {COLUMNS} FROM documents WHERE hash = ?1"),
            [hash],
            row_to_document,
        )
        .optional()?)
}

pub fn name_key_taken(
    conn: &Connection,
    name_key: &str,
    exclude_id: Option<&str>,
) -> AppResult<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM documents WHERE name_key = ?1 AND id IS NOT ?2)",
        params![name_key, exclude_id],
        |r| r.get(0),
    )?)
}

pub fn insert(conn: &Connection, row: &DocumentRow) -> AppResult<()> {
    conn.execute(
        &format!("INSERT INTO documents ({COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)"),
        params![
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
            row.updated_at
        ],
    )?;
    Ok(())
}

pub fn update_name(
    conn: &Connection,
    id: &str,
    display_name: &str,
    file_name: &str,
    name_key: &str,
) -> AppResult<()> {
    let changed = conn.execute(
        "UPDATE documents SET display_name = ?2, file_name = ?3, name_key = ?4, updated_at = ?5 WHERE id = ?1",
        params![id, display_name, file_name, name_key, now_ms()],
    )?;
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
    for id in ids {
        tx.execute(
            "UPDATE documents SET category_id = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, category_id, now],
        )?;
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
    conn.execute(
        "UPDATE documents SET created_at = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, created_at, updated_at],
    )?;
    Ok(())
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM documents WHERE id = ?1", [id])?;
    Ok(())
}
