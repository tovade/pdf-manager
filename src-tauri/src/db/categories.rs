use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use specta::Type;

use super::{new_id, now_ms};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
    pub icon: Option<String>,
    pub sort_order: i64,
}

#[derive(Debug, Clone, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CategoryInput {
    pub name: String,
    pub color: Option<String>,
    pub icon: Option<String>,
}

pub fn validate_category_name(name: &str) -> AppResult<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::InvalidName("Category name can't be empty".into()));
    }
    if name.chars().count() > 60 {
        return Err(AppError::InvalidName(
            "Category name is too long (max 60 characters)".into(),
        ));
    }
    Ok(name.to_string())
}

fn validate_color(color: Option<String>) -> AppResult<Option<String>> {
    match color {
        None => Ok(None),
        Some(c) if c.is_empty() => Ok(None),
        Some(c) => {
            let ok = c.len() == 7
                && c.starts_with('#')
                && c[1..].chars().all(|ch| ch.is_ascii_hexdigit());
            if ok {
                Ok(Some(c.to_ascii_lowercase()))
            } else {
                Err(AppError::Internal(format!("invalid color {c}")))
            }
        }
    }
}

fn row_to_category(r: &rusqlite::Row<'_>) -> rusqlite::Result<Category> {
    Ok(Category {
        id: r.get(0)?,
        name: r.get(1)?,
        color: r.get(2)?,
        icon: r.get(3)?,
        sort_order: r.get(4)?,
    })
}

pub fn list(conn: &Connection) -> AppResult<Vec<Category>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, color, icon, sort_order FROM categories ORDER BY sort_order, created_at",
    )?;
    let rows = stmt.query_map([], row_to_category)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Category> {
    conn.query_row(
        "SELECT id, name, color, icon, sort_order FROM categories WHERE id = ?1",
        [id],
        row_to_category,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound("Category not found".into()))
}

pub fn exists(conn: &Connection, id: &str) -> AppResult<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM categories WHERE id = ?1)",
        [id],
        |r| r.get(0),
    )?)
}

fn ensure_unique_name(conn: &Connection, name: &str, exclude_id: Option<&str>) -> AppResult<()> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM categories WHERE lower(name) = lower(?1) AND id IS NOT ?2)",
        params![name, exclude_id],
        |r| r.get(0),
    )?;
    if exists {
        return Err(AppError::NameConflict(format!(
            "A category named \"{name}\" already exists"
        )));
    }
    Ok(())
}

pub fn create(conn: &Connection, input: CategoryInput) -> AppResult<Category> {
    let name = validate_category_name(&input.name)?;
    ensure_unique_name(conn, &name, None)?;
    let color = validate_color(input.color)?;
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM categories",
        [],
        |r| r.get(0),
    )?;
    let id = new_id();
    conn.execute(
        "INSERT INTO categories (id, name, color, icon, sort_order, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, name, color, input.icon, sort_order, now_ms()],
    )?;
    get(conn, &id)
}

/// Recreates a category from a backup, keeping its id (so a later restore matches it by id),
/// appended after the existing categories.
pub fn insert_restored(conn: &Connection, category: &Category) -> AppResult<Category> {
    let name = validate_category_name(&category.name)?;
    ensure_unique_name(conn, &name, None)?;
    let color = validate_color(category.color.clone()).unwrap_or(None);
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM categories",
        [],
        |r| r.get(0),
    )?;
    conn.execute(
        "INSERT INTO categories (id, name, color, icon, sort_order, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![category.id, name, color, category.icon, sort_order, now_ms()],
    )?;
    get(conn, &category.id)
}

pub fn update(conn: &Connection, id: &str, input: CategoryInput) -> AppResult<Category> {
    let name = validate_category_name(&input.name)?;
    ensure_unique_name(conn, &name, Some(id))?;
    let color = validate_color(input.color)?;
    let changed = conn.execute(
        "UPDATE categories SET name = ?2, color = ?3, icon = ?4 WHERE id = ?1",
        params![id, name, color, input.icon],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("Category not found".into()));
    }
    get(conn, id)
}

/// Deletes the category; its documents become uncategorized (FK `ON DELETE SET NULL`).
pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM categories WHERE id = ?1", [id])?;
    Ok(())
}

/// Persists a new order. `ids` lists categories in their new order.
pub fn reorder(conn: &mut Connection, ids: &[String]) -> AppResult<()> {
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare_cached("UPDATE categories SET sort_order = ?2 WHERE id = ?1")?;
        for (i, id) in ids.iter().enumerate() {
            stmt.execute(params![id, i as i64])?;
        }
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn input(name: &str) -> CategoryInput {
        CategoryInput {
            name: name.into(),
            color: Some("#FF0000".into()),
            icon: None,
        }
    }

    #[test]
    fn crud_and_reorder() {
        let mut conn = open_in_memory().unwrap();
        let a = create(&conn, input("Work")).unwrap();
        let b = create(&conn, input("Taxes")).unwrap();
        assert_eq!(a.color.as_deref(), Some("#ff0000"));
        assert_eq!((a.sort_order, b.sort_order), (0, 1));

        assert!(matches!(
            create(&conn, input("work")),
            Err(AppError::NameConflict(_))
        ));
        assert!(matches!(
            create(&conn, input("   ")),
            Err(AppError::InvalidName(_))
        ));

        let renamed = update(&conn, &a.id, input("Job")).unwrap();
        assert_eq!(renamed.name, "Job");

        reorder(&mut conn, &[b.id.clone(), a.id.clone()]).unwrap();
        let names: Vec<_> = list(&conn).unwrap().into_iter().map(|c| c.name).collect();
        assert_eq!(names, ["Taxes", "Job"]);

        delete(&conn, &b.id).unwrap();
        assert_eq!(list(&conn).unwrap().len(), 1);
    }
}
