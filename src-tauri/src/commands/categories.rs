use super::{AppStateRef, blocking};
use crate::db::categories::{self, Category, CategoryInput};
use crate::error::AppResult;

#[tauri::command]
#[specta::specta]
pub async fn list_categories(state: AppStateRef<'_>) -> AppResult<Vec<Category>> {
    blocking(&state, |s| categories::list(&s.read_db())).await
}

#[tauri::command]
#[specta::specta]
pub async fn create_category(state: AppStateRef<'_>, input: CategoryInput) -> AppResult<Category> {
    blocking(&state, move |s| categories::create(&s.db(), input)).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_category(
    state: AppStateRef<'_>,
    id: String,
    input: CategoryInput,
) -> AppResult<Category> {
    blocking(&state, move |s| categories::update(&s.db(), &id, input)).await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_category(state: AppStateRef<'_>, id: String) -> AppResult<()> {
    blocking(&state, move |s| categories::delete(&s.db(), &id)).await
}

#[tauri::command]
#[specta::specta]
pub async fn reorder_categories(state: AppStateRef<'_>, ids: Vec<String>) -> AppResult<()> {
    blocking(&state, move |s| categories::reorder(&mut s.db(), &ids)).await
}
