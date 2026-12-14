//! PDFShelf backend.

mod backup;
mod commands;
mod db;
mod error;
mod ocr;
mod organize;
mod paths;
mod pdf;
mod protocol;
mod searchable;
mod state;
mod storage;
mod webview;

use std::sync::Arc;

use tauri::{Emitter, Manager};
use tauri_specta::{Builder, collect_commands};

use crate::paths::Paths;
use crate::pdf::worker::PdfWorker;
use crate::state::AppState;

/// All typed commands. Bindings are generated into `src/bindings.ts`.
fn specta_builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new()
        .commands(collect_commands![
            commands::categories::list_categories,
            commands::categories::create_category,
            commands::categories::update_category,
            commands::categories::delete_category,
            commands::categories::reorder_categories,
            commands::documents::list_documents,
            commands::documents::import_files,
            commands::documents::move_documents,
            commands::documents::rename_document,
            commands::documents::batch_rename,
            commands::documents::check_document_name,
            commands::documents::delete_documents,
            commands::documents::reveal_document,
            commands::documents::open_document_in_app,
            commands::links::open_url,
            commands::external::open_external,
            commands::external::list_external_documents,
            commands::external::close_external,
            commands::external::save_external_to_library,
            commands::external::take_pending_opens,
            commands::annotations::list_annotations,
            commands::annotations::save_annotations,
            commands::export::export_document,
            commands::backup::create_backup,
            commands::backup::restore_backup,
            commands::organize::compose_document,
            commands::forms::list_form_values,
            commands::forms::save_form_values,
            commands::ocr::make_searchable,
            commands::ocr::cancel_ocr,
        ])
        .typ::<error::AppError>()
        // Timestamps and sizes are i64 but always far below 2^53.
        .dangerously_cast_bigints_to_number()
        // One TS type per Rust type (our Serialize/Deserialize shapes are identical).
        .disable_serde_phases()
}

// Bindings are generated in debug builds (and `cargo test export_bindings`), not in release.
#[cfg(any(debug_assertions, test))]
const BINDINGS_PATH: &str = "../src/bindings.ts";

#[cfg(any(debug_assertions, test))]
fn export_bindings(builder: &Builder<tauri::Wry>) {
    builder
        .export(
            specta_typescript::Typescript::default().header("// @ts-nocheck\n/* eslint-disable */"),
            BINDINGS_PATH,
        )
        .expect("failed to export TypeScript bindings");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = specta_builder();
    #[cfg(debug_assertions)]
    export_bindings(&builder);

    tauri::Builder::default()
        // Must be first: a second launch ("Open with PDFShelf" while running) hands its
        // PDFs to this instance and exits.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let files = commands::external::pdf_args(args, std::path::Path::new(&cwd));
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            if !files.is_empty() {
                let _ = app.emit_to("main", commands::external::OPEN_FILES_EVENT, files);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(builder.invoke_handler())
        .register_asynchronous_uri_scheme_protocol(protocol::SCHEME, protocol::handle)
        .setup(move |app| {
            builder.mount_events(app);
            if let Some(window) = app.get_webview_window("main") {
                webview::enable_pinch_zoom(&window);
            }

            let paths = Paths::new(app.path().app_data_dir()?)?;
            paths.clean_tmp();
            let writer = db::open(&paths.db_file())?;
            let reader = db::open_readonly(&paths.db_file())?;
            // Opened (not imported) PDFs only live for one session.
            db::documents::delete_externals(&writer)?;
            let pdf = PdfWorker::spawn(pdf::library_path(app.path().resource_dir().ok()));
            let ocr = ocr::Ocr::new(ocr::models_dir(app.path().resource_dir().ok()));
            let state = AppState::new(writer, reader, paths, pdf, ocr);
            let cwd = std::env::current_dir().unwrap_or_default();
            state.set_pending_opens(commands::external::pdf_args(std::env::args(), &cwd));
            app.manage(Arc::new(state));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running PDFShelf");
}

#[cfg(test)]
mod tests {
    /// `cargo test export_bindings` regenerates `src/bindings.ts` without launching the app.
    #[test]
    fn export_bindings() {
        super::export_bindings(&super::specta_builder());
    }
}
