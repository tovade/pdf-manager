//! Values entered into a PDF's form fields (AcroForm). Like annotations, they're stored
//! next to the document and the original file is never modified.
//!
//! Each saved field also carries `widgets`: where the field appears and what to draw there
//! on export. The frontend lays this out with the same shapes and text layout as
//! annotations, so the export matches the screen.

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use specta::Type;

use super::annotations::{AnnotationPayload, TsNumber};
use super::now_ms;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum FormValue {
    Text {
        value: String,
    },
    Checkbox {
        checked: bool,
    },
    /// The export value of the selected button, or none selected.
    Radio {
        selected: Option<String>,
    },
    /// Export values of the selected options (one for a combo box), and their positions in
    /// the field's option list (used to select them with PDFium on export).
    Choice {
        selected: Vec<String>,
        #[serde(default)]
        indices: Vec<u32>,
    },
    /// A drawn signature (visual only, not a certified digital signature): pen strokes as
    /// `[x, y, pressure]` with x/y from 0 to 1 across the field as displayed (y down).
    Signature {
        #[specta(type = Vec<Vec<[TsNumber; 3]>>)]
        strokes: Vec<Vec<[f64; 3]>>,
    },
}

/// One on-page appearance of a field (a field can have several, even on other pages).
#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FormWidget {
    pub page_index: i64,
    /// The widget's rectangle in user space: `[x0, y0, x1, y1]`. On export the PDF's own
    /// widget at this spot is removed and `drawing` takes its place.
    #[specta(type = [TsNumber; 4])]
    pub rect: [f64; 4],
    pub drawing: Vec<AnnotationPayload>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FormFieldValue {
    pub field_name: String,
    pub value: FormValue,
    /// The value as displayed when the field has a format (e.g. "$1,234.50").
    #[serde(default)]
    pub display: Option<String>,
    /// Fallback drawing, used on export only for fields PDFium can't fill (and signatures).
    pub widgets: Vec<FormWidget>,
}

/// A stored row with its JSON left as text (used by backups).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RawFormValue {
    pub document_id: String,
    pub field_name: String,
    pub data: String,
    pub updated_at: i64,
}

fn validate(v: &FormFieldValue) -> AppResult<()> {
    if v.field_name.is_empty() {
        return Err(AppError::Internal("empty form field name".into()));
    }
    for w in &v.widgets {
        if w.page_index < 0 || !w.rect.iter().all(|n| n.is_finite()) {
            return Err(AppError::Internal("invalid form widget".into()));
        }
    }
    Ok(())
}

pub fn list(conn: &Connection, document_id: &str) -> AppResult<Vec<FormFieldValue>> {
    let mut stmt = conn.prepare_cached(
        "SELECT data FROM form_values WHERE document_id = ?1 ORDER BY field_name",
    )?;
    let rows = stmt.query_map([document_id], |r| r.get::<_, String>(0))?;
    let mut out = Vec::new();
    for row in rows {
        // Skip (rather than fail on) a row we can't parse, e.g. from a newer app version.
        if let Ok(v) = serde_json::from_str(&row?) {
            out.push(v);
        }
    }
    Ok(out)
}

/// Replaces all saved values of a document with `values`.
pub fn replace_all(
    conn: &Connection,
    document_id: &str,
    values: &[FormFieldValue],
) -> AppResult<()> {
    for v in values {
        validate(v)?;
    }
    let tx = conn.unchecked_transaction()?;
    replace_all_in_tx(&tx, document_id, values)?;
    tx.commit()?;
    Ok(())
}

/// Same as `replace_all`, when the caller is already inside a transaction.
pub fn replace_all_in_tx(
    tx: &Connection,
    document_id: &str,
    values: &[FormFieldValue],
) -> AppResult<()> {
    for v in values {
        validate(v)?;
    }
    tx.prepare_cached("DELETE FROM form_values WHERE document_id = ?1")?
        .execute([document_id])?;
    let now = now_ms();
    let mut stmt = tx.prepare_cached(
        "INSERT OR REPLACE INTO form_values (document_id, field_name, data, updated_at)
         VALUES (?1, ?2, ?3, ?4)",
    )?;
    for v in values {
        stmt.execute(params![
            document_id,
            v.field_name,
            serde_json::to_string(v)?,
            now
        ])?;
    }
    Ok(())
}

pub fn list_all_raw(conn: &Connection) -> AppResult<Vec<RawFormValue>> {
    let mut stmt = conn.prepare_cached(
        "SELECT document_id, field_name, data, updated_at FROM form_values
         ORDER BY document_id, field_name",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(RawFormValue {
            document_id: r.get(0)?,
            field_name: r.get(1)?,
            data: r.get(2)?,
            updated_at: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn list_raw_for_document(conn: &Connection, document_id: &str) -> AppResult<Vec<RawFormValue>> {
    let mut stmt = conn.prepare_cached(
        "SELECT document_id, field_name, data, updated_at FROM form_values
         WHERE document_id = ?1 ORDER BY field_name",
    )?;
    let rows = stmt.query_map([document_id], |r| {
        Ok(RawFormValue {
            document_id: r.get(0)?,
            field_name: r.get(1)?,
            data: r.get(2)?,
            updated_at: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Inserts the row unless that field already has a saved value (local values win).
pub fn insert_raw_if_absent(conn: &Connection, v: &RawFormValue) -> AppResult<bool> {
    let mut stmt = conn.prepare_cached(
        "INSERT OR IGNORE INTO form_values (document_id, field_name, data, updated_at)
         VALUES (?1, ?2, ?3, ?4)",
    )?;
    let changed = stmt.execute(params![v.document_id, v.field_name, v.data, v.updated_at])?;
    Ok(changed > 0)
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
                page_count: 1,
                category_id: None,
                size_bytes: 1,
                parent_document_id: None,
                created_at: 0,
                updated_at: 0,
                external_path: None,
                external_hash: None,
            },
        )
        .unwrap();
    }

    fn field(name: &str, value: FormValue) -> FormFieldValue {
        FormFieldValue {
            field_name: name.into(),
            value,
            display: None,
            widgets: vec![FormWidget {
                page_index: 0,
                rect: [10.0, 10.0, 110.0, 30.0],
                drawing: vec![],
            }],
        }
    }

    #[test]
    fn value_json_shape_is_tagged_camel_case() {
        let json = serde_json::to_value(field(
            "a",
            FormValue::Radio {
                selected: Some("Yes".into()),
            },
        ))
        .unwrap();
        assert_eq!(json["fieldName"], "a");
        assert_eq!(json["value"]["kind"], "radio");
        assert_eq!(json["widgets"][0]["pageIndex"], 0);
    }

    #[test]
    fn replace_list_cascade_and_raw_merge() {
        let conn = open_in_memory().unwrap();
        doc(&conn, "d");
        let name = field(
            "name",
            FormValue::Text {
                value: "Ada".into(),
            },
        );
        let agree = field("agree", FormValue::Checkbox { checked: true });
        replace_all(&conn, "d", &[name.clone(), agree.clone()]).unwrap();
        assert_eq!(list(&conn, "d").unwrap(), vec![agree.clone(), name.clone()]);

        replace_all(&conn, "d", std::slice::from_ref(&name)).unwrap();
        assert_eq!(list(&conn, "d").unwrap(), vec![name.clone()]);

        let raw = list_all_raw(&conn).unwrap();
        assert_eq!(raw.len(), 1);
        assert!(
            !insert_raw_if_absent(&conn, &raw[0]).unwrap(),
            "already there"
        );
        let other = RawFormValue {
            field_name: "agree".into(),
            data: serde_json::to_string(&agree).unwrap(),
            ..raw[0].clone()
        };
        assert!(insert_raw_if_absent(&conn, &other).unwrap());
        assert_eq!(list(&conn, "d").unwrap().len(), 2);

        let mut bad = name.clone();
        bad.widgets[0].page_index = -1;
        assert!(replace_all(&conn, "d", &[bad]).is_err());
        assert_eq!(
            list(&conn, "d").unwrap().len(),
            2,
            "a rejected save changes nothing"
        );

        documents::delete(&conn, "d").unwrap();
        assert!(
            list_all_raw(&conn).unwrap().is_empty(),
            "cascades with the document"
        );
    }
}
