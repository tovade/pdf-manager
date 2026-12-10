//! Non-destructive annotations. Geometry is stored in PDF user space (points, origin at
//! the bottom-left of the unrotated page), so it is independent of zoom and rotation.

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use specta::Type;

use super::now_ms;
use crate::error::{AppError, AppResult};

/// `[x, y, pressure]` in PDF points; pressure is 0..1.
pub type StrokePoint = [f64; 3];

/// Exports an `f64` field as a plain TS `number`. specta renders floats as `number | null`
/// (serde writes NaN/Infinity as null), but ours are always finite: JSON can't carry NaN,
/// and `null` fails to deserialize into `f64`, so non-finite values are rejected on input.
pub(crate) type TsNumber = i32;

#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AnnotationPayload {
    Pen {
        #[specta(type = Vec<[TsNumber; 3]>)]
        points: Vec<StrokePoint>,
        color: String,
        #[specta(type = TsNumber)]
        width: f64,
        /// Filled outline polygon (`[x, y]`, user space) computed by the frontend from the
        /// pressure-sensitive stroke, so the export matches the screen exactly.
        #[serde(default)]
        #[specta(type = Vec<[TsNumber; 2]>)]
        outline: Vec<[f64; 2]>,
    },
    Highlighter {
        #[specta(type = Vec<[TsNumber; 3]>)]
        points: Vec<StrokePoint>,
        color: String,
        #[specta(type = TsNumber)]
        width: f64,
    },
    /// `x, y` is the top-left corner in user space (so `y` is the larger coordinate).
    /// `lines` holds the wrapped lines computed by the frontend so export never re-measures.
    Text {
        #[specta(type = TsNumber)]
        x: f64,
        #[specta(type = TsNumber)]
        y: f64,
        #[specta(type = TsNumber)]
        width: f64,
        #[specta(type = TsNumber)]
        height: f64,
        text: String,
        #[specta(type = TsNumber)]
        font_size: f64,
        color: String,
        lines: Vec<String>,
        /// Page rotation (degrees) at creation time, so the text reads upright.
        rotation: i32,
    },
    Rect {
        #[specta(type = TsNumber)]
        x: f64,
        #[specta(type = TsNumber)]
        y: f64,
        #[specta(type = TsNumber)]
        width: f64,
        #[specta(type = TsNumber)]
        height: f64,
        stroke: String,
        fill: Option<String>,
        #[specta(type = TsNumber)]
        stroke_width: f64,
    },
    Ellipse {
        #[specta(type = TsNumber)]
        x: f64,
        #[specta(type = TsNumber)]
        y: f64,
        #[specta(type = TsNumber)]
        width: f64,
        #[specta(type = TsNumber)]
        height: f64,
        stroke: String,
        fill: Option<String>,
        #[specta(type = TsNumber)]
        stroke_width: f64,
    },
    Line {
        #[specta(type = TsNumber)]
        x1: f64,
        #[specta(type = TsNumber)]
        y1: f64,
        #[specta(type = TsNumber)]
        x2: f64,
        #[specta(type = TsNumber)]
        y2: f64,
        color: String,
        #[specta(type = TsNumber)]
        width: f64,
    },
    Arrow {
        #[specta(type = TsNumber)]
        x1: f64,
        #[specta(type = TsNumber)]
        y1: f64,
        #[specta(type = TsNumber)]
        x2: f64,
        #[specta(type = TsNumber)]
        y2: f64,
        color: String,
        #[specta(type = TsNumber)]
        width: f64,
    },
    /// A sticky note: an icon centred on `x, y` (user space) carrying a text comment.
    /// Exported as a real PDF text (note) annotation, so other viewers show the comment.
    Note {
        #[specta(type = TsNumber)]
        x: f64,
        #[specta(type = TsNumber)]
        y: f64,
        text: String,
        color: String,
    },
}

impl AnnotationPayload {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Pen { .. } => "pen",
            Self::Highlighter { .. } => "highlighter",
            Self::Text { .. } => "text",
            Self::Rect { .. } => "rect",
            Self::Ellipse { .. } => "ellipse",
            Self::Line { .. } => "line",
            Self::Arrow { .. } => "arrow",
            Self::Note { .. } => "note",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Annotation {
    pub id: String,
    pub document_id: String,
    pub page_index: i64,
    pub z_index: i64,
    pub payload: AnnotationPayload,
}

pub fn list_for_document(conn: &Connection, document_id: &str) -> AppResult<Vec<Annotation>> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, document_id, page_index, z_index, payload FROM annotations
         WHERE document_id = ?1 ORDER BY page_index, z_index, created_at",
    )?;
    let rows = stmt.query_map([document_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, String>(4)?,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (id, document_id, page_index, z_index, payload) = row?;
        // Skip (rather than fail on) a row we can't parse, e.g. from a newer app version.
        if let Ok(payload) = serde_json::from_str(&payload) {
            out.push(Annotation {
                id,
                document_id,
                page_index,
                z_index,
                payload,
            });
        }
    }
    Ok(out)
}

fn upsert_in_tx(tx: &Connection, document_id: &str, items: &[Annotation]) -> AppResult<()> {
    let now = now_ms();
    let mut stmt = tx.prepare_cached(
        "INSERT INTO annotations (id, document_id, page_index, kind, z_index, payload, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
         ON CONFLICT(id) DO UPDATE SET page_index = excluded.page_index, kind = excluded.kind,
           z_index = excluded.z_index, payload = excluded.payload, updated_at = excluded.updated_at
         WHERE annotations.document_id = excluded.document_id",
    )?;
    for a in items {
        if a.document_id != document_id {
            return Err(AppError::Internal(
                "annotation belongs to another document".into(),
            ));
        }
        if a.page_index < 0 {
            return Err(AppError::Internal("negative page index".into()));
        }
        let payload = serde_json::to_string(&a.payload)?;
        stmt.execute(params![
            a.id,
            document_id,
            a.page_index,
            a.payload.kind(),
            a.z_index,
            payload,
            now
        ])?;
    }
    Ok(())
}

fn delete_in_tx(tx: &Connection, document_id: &str, ids: &[String]) -> AppResult<()> {
    let mut stmt =
        tx.prepare_cached("DELETE FROM annotations WHERE id = ?1 AND document_id = ?2")?;
    for id in ids {
        stmt.execute(params![id, document_id])?;
    }
    Ok(())
}

/// Inserts or replaces the given annotations (all must belong to `document_id`).
#[cfg(test)]
pub fn upsert(conn: &mut Connection, document_id: &str, items: &[Annotation]) -> AppResult<()> {
    let tx = conn.transaction()?;
    upsert_in_tx(&tx, document_id, items)?;
    tx.commit()?;
    Ok(())
}

/// Applies both upserts and deletes for `document_id` in a single atomic transaction.
pub fn save_batch(
    conn: &mut Connection,
    document_id: &str,
    upserts: &[Annotation],
    deletes: &[String],
) -> AppResult<()> {
    if upserts.is_empty() && deletes.is_empty() {
        return Ok(());
    }
    let tx = conn.transaction()?;
    if !upserts.is_empty() {
        upsert_in_tx(&tx, document_id, upserts)?;
    }
    if !deletes.is_empty() {
        delete_in_tx(&tx, document_id, deletes)?;
    }
    tx.commit()?;
    Ok(())
}

/// An annotation row exactly as stored, with the payload left as JSON text. Backups use this
/// so they never drop rows this version can't parse.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RawAnnotation {
    pub id: String,
    pub document_id: String,
    pub page_index: i64,
    pub kind: String,
    pub z_index: i64,
    pub payload: String,
    pub created_at: i64,
    pub updated_at: i64,
}

fn row_to_raw(r: &rusqlite::Row<'_>) -> rusqlite::Result<RawAnnotation> {
    Ok(RawAnnotation {
        id: r.get(0)?,
        document_id: r.get(1)?,
        page_index: r.get(2)?,
        kind: r.get(3)?,
        z_index: r.get(4)?,
        payload: r.get(5)?,
        created_at: r.get(6)?,
        updated_at: r.get(7)?,
    })
}

macro_rules! raw_columns {
    () => {
        "id, document_id, page_index, kind, z_index, payload, created_at, updated_at"
    };
}

pub fn list_all_raw(conn: &Connection) -> AppResult<Vec<RawAnnotation>> {
    let mut stmt = conn.prepare_cached(concat!(
        "SELECT ",
        raw_columns!(),
        " FROM annotations ORDER BY document_id, page_index, z_index, created_at"
    ))?;
    let rows = stmt.query_map([], row_to_raw)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn list_raw_for_document(
    conn: &Connection,
    document_id: &str,
) -> AppResult<Vec<RawAnnotation>> {
    let mut stmt = conn.prepare_cached(concat!(
        "SELECT ",
        raw_columns!(),
        " FROM annotations WHERE document_id = ?1 ORDER BY page_index, z_index, created_at"
    ))?;
    let rows = stmt.query_map([document_id], row_to_raw)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Inserts the row unless an annotation with the same id already exists (local edits win).
/// Returns whether it was inserted.
pub fn insert_raw_if_absent(conn: &Connection, a: &RawAnnotation) -> AppResult<bool> {
    if a.page_index < 0 {
        return Err(AppError::Internal("negative page index".into()));
    }
    let mut stmt = conn.prepare_cached(
        "INSERT OR IGNORE INTO annotations (id, document_id, page_index, kind, z_index, payload, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
    )?;
    let changed = stmt.execute(params![
        a.id,
        a.document_id,
        a.page_index,
        a.kind,
        a.z_index,
        a.payload,
        a.created_at,
        a.updated_at
    ])?;
    Ok(changed > 0)
}

#[cfg(test)]
pub fn delete(conn: &mut Connection, document_id: &str, ids: &[String]) -> AppResult<()> {
    let tx = conn.transaction()?;
    delete_in_tx(&tx, document_id, ids)?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::documents::{self, DocumentRow};
    use crate::db::open_in_memory;

    fn doc(conn: &Connection, id: &str) {
        documents::insert(
            conn,
            &DocumentRow {
                id: id.into(),
                display_name: id.into(),
                file_name: format!("{id}.pdf"),
                name_key: format!("{id}.pdf"),
                hash: format!("hash-{id}"),
                page_count: 3,
                category_id: None,
                size_bytes: 10,
                parent_document_id: None,
                created_at: 0,
                updated_at: 0,
                external_path: None,
                external_hash: None,
            },
        )
        .unwrap();
    }

    #[test]
    fn payload_json_shape_is_tagged_camel_case() {
        let p = AnnotationPayload::Rect {
            x: 1.0,
            y: 2.0,
            width: 3.0,
            height: 4.0,
            stroke: "#000000".into(),
            fill: None,
            stroke_width: 2.0,
        };
        let json = serde_json::to_value(&p).unwrap();
        assert_eq!(json["kind"], "rect");
        assert_eq!(json["strokeWidth"], 2.0);
    }

    #[test]
    fn upsert_list_delete_and_cascade() {
        let mut conn = open_in_memory().unwrap();
        doc(&conn, "d1");
        let mut a = Annotation {
            id: "a1".into(),
            document_id: "d1".into(),
            page_index: 1,
            z_index: 0,
            payload: AnnotationPayload::Line {
                x1: 0.0,
                y1: 0.0,
                x2: 10.0,
                y2: 10.0,
                color: "#ff0000".into(),
                width: 2.0,
            },
        };
        upsert(&mut conn, "d1", std::slice::from_ref(&a)).unwrap();
        a.z_index = 5;
        upsert(&mut conn, "d1", std::slice::from_ref(&a)).unwrap();
        let got = list_for_document(&conn, "d1").unwrap();
        assert_eq!(got, vec![a.clone()]);

        delete(&mut conn, "d1", &["a1".into()]).unwrap();
        assert!(list_for_document(&conn, "d1").unwrap().is_empty());

        upsert(&mut conn, "d1", &[a]).unwrap();
        documents::delete(&conn, "d1").unwrap();
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM annotations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0, "annotations cascade-delete with their document");
    }
}
