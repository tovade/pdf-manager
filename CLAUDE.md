# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

PDFShelf: a local-first Tauri v2 desktop app (Rust backend + React 19/TypeScript frontend) for importing, organizing, renaming and annotating PDFs, with form filling, page organizing/merging, OCR and whole-library backups. The package manager is **Bun**.

## Commands

```sh
bun install
bun run fetch-pdfium        # one-time: downloads PDFium into src-tauri/resources/pdfium
bun run fetch-ocr-models    # one-time: downloads the ocrs models (~12 MB) into src-tauri/resources/ocr
bun tauri dev               # Vite on :1420 + the app, with hot reload
bun tauri build             # installers in src-tauri/target/release/bundle/ (msi + nsis on Windows, ~5 min)
bun run build:linux         # .deb/.rpm/AppImage via Docker (Ubuntu 22.04) into src-tauri/target/linux-bundle/; builds the committed HEAD

bun run typecheck           # tsc for the app and node configs
bun run lint                # ESLint (typescript-eslint strict, no `any`, no `!`)
bun run format:check        # Prettier (with tailwind plugin)
bun run test                # Vitest, src/**/*.test.ts, node environment
bunx vitest run src/features/annotations/geometry.test.ts   # single test file
bunx vitest run -t "name of test"                            # single test by name
bun run check:rust          # cargo fmt --check, clippy -D warnings, cargo test
cd src-tauri && cargo test <name>                            # single Rust test
bun run verify-export       # export a sample PDF in Rust, re-parse it with pdf.js
bun run fixtures            # generate test PDFs into fixtures/generated/ (incl. form.pdf with every field type)
cd src-tauri && cargo test -- --ignored write_scan_sample    # fixtures/generated/scan-sample.pdf (image-only, for OCR)
```

The two `fetch-*` scripts are the only network steps; the app itself never goes online. Rust tests use the real PDFium and OCR models, so both must be fetched first.

On Windows, a running dev app locks `pdfium.dll` in `target/debug`; run Rust checks with a separate target dir: `CARGO_TARGET_DIR=target/check cargo clippy`.

## Architecture

### Frontend ↔ backend contract

- [src/bindings.ts](src/bindings.ts) is **generated** by tauri-specta — never edit it by hand. It is regenerated on every debug run or with `cd src-tauri && cargo test export_bindings`.
- Adding a backend command: write it in `src-tauri/src/commands/`, register it in `collect_commands!` in [src-tauri/src/lib.rs](src-tauri/src/lib.rs), then regenerate bindings.
- The frontend imports commands/types via [src/lib/api.ts](src/lib/api.ts) (re-exports `commands` and types; `errorMessage()` for display).
- Errors are `AppError` ([src-tauri/src/error.rs](src-tauri/src/error.rs)), serialized as `{ kind, message }` with camelCase kinds so the UI can branch (e.g. `invalidName`, `nameConflict`, `fileInUse`, `invalidBackup`, `ocrUnavailable`, `cancelled`).
- Long operations report progress through a `tauri::ipc::Channel` argument (import, backup/restore, OCR).

### Frontend state

- Server data goes through TanStack Query hooks in [src/lib/queries.ts](src/lib/queries.ts) (`queryKeys` for documents, categories, annotations per doc).
- UI/client state lives in Zustand stores in `src/stores/` (selection, viewer tabs, UI, library dialogs/rename).
- Annotations have their own Zustand store ([store.ts](src/features/annotations/store.ts)) with command-based undo/redo ([history.ts](src/features/annotations/history.ts)) and module-level debounced autosave with retries ([autosave.ts](src/features/annotations/autosave.ts)) that flushes on window blur and before close — saves must survive a tab closing. `flushAll()` also flushes form values; call it before anything that reads them from the database (export, backup, organize, OCR).
- Undo/redo is **one timeline per document** across annotations and form values ([history/timeline.ts](src/features/history/timeline.ts)): both stores emit new edits via [history/events.ts](src/features/history/events.ts); shortcuts and the toolbar call `undoDoc`/`redoDoc`, never a store's own `undo`.
- UI components in `src/components/ui/` are shadcn/ui (Tailwind v4); path alias `@` → `src`.
- **Themes:** two axes on `<html>`: `.dark` (mode) and `data-theme` (palette, absent = blue), plus `data-dark-pages` (inverts `.pdf-page` boxes, display only). Prefs live in localStorage ([lib/theme/prefs.ts](src/lib/theme/prefs.ts)) and are applied before first paint by the script in `index.html` — keep both in sync. Colours are tokens in [index.css](src/index.css): accent palettes set only `--accent-*`, full themes also override neutrals in `[data-theme="x"]:not(.dark)` / `[data-theme="x"].dark`. Never hard-code UI colours (PDF page content stays white). `theme-contrast.test.ts` checks WCAG contrast for every palette × mode, so tokens must stay plain `oklch()`/`var()`/`calc()`.
- **UI strings** go through `t("section.key", { vars })` from [src/lib/i18n](src/lib/i18n/index.ts), never hard-coded. [locales/en.ts](src/lib/i18n/locales/en.ts) is the source of truth; keys and `{placeholders}` are type-checked, plurals are `{ one, other }` objects picked by `count`. The locale is fixed at startup, so `t` also works outside React (toasts, file dialogs). Backend error messages (`AppError.message`) are still English.
- **Keyboard shortcuts:** handlers live with their features; [shortcuts/shortcuts.ts](src/features/shortcuts/shortcuts.ts) holds the combos shown in tooltips/menus and the cheat sheet (`?` / F1) — update it when adding or changing a shortcut. Show combos with `ShortcutKeys`/`LabelWithShortcut` (`<kbd>`, readable in tooltips) and set `aria-keyshortcuts`.

### Backend (`src-tauri/src/`)

- `AppState` ([state.rs](src-tauri/src/state.rs)) holds two SQLite connections: `db()` (writer) and `read_db()` (reader, WAL) so listing/thumbnails aren't blocked by long imports, plus the PDFium worker and the OCR engine. Migrations are in `db/migrations/` (append new ones, never edit shipped ones).
- `storage/` keeps library files in sync with the database: files are stored as `<display name>.<ext>`, so renaming in-app renames the file on disk (with rollback if the DB update fails). Imports copy files and dedupe by content hash. `storage::import_file(..., parent)` is how every derived PDF (export version, organized, OCR) enters the library.
- **Office documents** (`.docx`/`.pptx`/`.xlsx`, [storage/format.rs](src-tauri/src/storage/format.rs)): the library also stores, renames, categorizes and backs them up. A document's `format` comes from its file extension (no DB column); `name_key` includes the extension, so "Report.pdf" and "Report.docx" can coexist. They are validated and counted (slides/sheets/Word's saved page count) by reading the zip, thumbnails are the preview Office embeds (if any, otherwise an icon), and opening one calls `open_document_in_app` (system default app). Everything PDF-specific (viewer, organize/merge, OCR, export) is hidden for them via `isPdf()` ([lib/document-format.ts](src/lib/document-format.ts)).
- **PDFium is not thread-safe**: all PDF work runs as jobs on a single worker thread ([pdf/worker.rs](src-tauri/src/pdf/worker.rs)). The worker keeps the last doc open briefly — call `PdfWorker::release()` before renaming/deleting files, or Windows will refuse with a sharing violation. `PdfProbe` (and `organize::Composer`) are traits so logic is testable without PDFium.
- Raw PDFium calls that pdfium-render doesn't wrap (form-fill engine, moving/deleting/importing pages, flattening, saving) go through the safe wrapper in [pdf/raw.rs](src-tauri/src/pdf/raw.rs); keep all `unsafe` there. Documents are opened from memory so any file name works.
- `protocol.rs` serves the `thumb://` scheme: lazily rendered thumbnails cached by content hash (renames don't invalidate). Thumbnails show the PDF's own form values, not entered ones.
- Viewing uses pdf.js on the frontend; PDFium (backend) does thumbnails, validation, export, form filling, page organizing and OCR rendering.

### Annotations coordinate model

- Annotations are stored per page in **PDF user space** (points, origin bottom-left of the _unrotated_ page), independent of zoom/rotation.
- On screen, each page has an SVG overlay whose transform maps user space to display. Text is laid out with the bundled Noto Sans ([assets/fonts](assets/fonts)) and the wrapped lines are saved, so export matches the screen.
- On export, Rust redraws the same geometry with PDFium (pen = filled outlines via perfect-freehand, highlighter = multiply blend, text = embedded-font text objects rotated upright). **The original PDF is never modified** — export writes a new file. Frontend geometry/text-layout changes must stay consistent with `pdf/export.rs`; the Rust export round-trip test checks pixel positions predicted by the frontend math, including rotated pages.
- **Sticky notes** (`note` kind) are an icon centred on a user-space point (`NOTE_SIZE` pt, the same on every rotation) with a comment; export writes them as real PDF text (note) annotations, not page content. The annotations panel ([panel.tsx](src/features/annotations/panel.tsx), toggled per document) lists every annotation by page with jump/filter/delete; deletes go through `commit`, so they're undoable.

### Forms ([src/features/forms/](src/features/forms))

- Fields come from pdf.js widget annotations (`fields.ts`, parsed defensively; `getFieldObjects()` is a cheap "has a form?" check). Values live in the form store (`store.ts`) and are saved per document in the `form_values` table; a value equal to the PDF's own is forgotten.
- **Display:** entered values are written into `pdf.annotationStorage` (`storage.ts`) and pages render with `AnnotationMode.ENABLE_STORAGE`, so pdf.js draws filled fields in the PDF's own look. The overlay (`form-layer.tsx`) only provides transparent controls (and draws signatures).
- Acrobat format/keystroke/calculate scripts (`AFNumber_Format`, `AFSimple_Calculate`, …) are **parsed, never executed** (`acrobat.ts`); anything else is ignored.
- **Export:** `pdf/form_fill.rs` writes values into the real fields with PDFium's form engine (then flattens unless "keep fillable"); fields it can't fill and signatures fall back to the saved `widgets[].drawing` (annotation payloads) in `pdf/export.rs`.
- **Organizing:** if the first source has a form, `pdf/rearrange.rs` edits that PDF in place (keeps its AcroForm); other/repeated pages come from flattened-with-values copies.

### Other features

- **Backup** ([backup/mod.rs](src-tauri/src/backup/mod.rs)): one zip (`manifest.json`, `data.json`, `files/<doc id>.pdf`). Restore _merges_ (never deletes/overwrites); new data fields must be `#[serde(default)]` so old backups still restore.
- **Organize/merge** ([organize.rs](src-tauri/src/organize.rs)): always a new document; annotations are copied by page (rotation only changes `/Rotate`, so no coordinate math).
- **OCR** ([ocr.rs](src-tauri/src/ocr.rs), [searchable.rs](src-tauri/src/searchable.rs), [pdf/ocr_layer.rs](src-tauri/src/pdf/ocr_layer.rs)): pages render on the PDFium worker, ocrs recognizes on the command's thread, words go back as invisible text (mapped with `pixels_to_points`, which handles rotation). Latin script only.
- **Opened (external) PDFs** ([commands/external.rs](src-tauri/src/commands/external.rs), [features/external/](src/features/external)): "Open with", CLI args (single-instance plugin forwards them as an `open-files` event; startup args via `take_pending_opens`) and "Open" in the library header. They get a real `documents` row with `external_path` set (sentinel `name_key`/`hash`, real hash in `external_hash`), so annotations/forms/export work by id; `documents::list` excludes them (and so do backups). Read files via `DocumentRow::source_file`, never `paths.document_file` directly. "Save to library" converts the row in place (same id); rows are purged on startup. Organize and OCR are hidden for them since they create library documents.

### PDFium gotchas (learned the hard way)

- Text extraction returns nothing for pages displayed at 90°/270° — test text on upright pages, rotation via thumbnail shape.
- Mouse clicks via `FORM_OnLButtonDown/Up` don't commit checkbox/radio values; use focus + `FORM_OnChar` (Space), see `RawForm::press`.
- `FPDFPage_Flatten` flattens _all_ annotations on the page, so only flatten documents that have a form.

### Security

Touchpad pinch: wry only enables WebView2 pinch zoom together with `zoomHotkeysEnabled` (which would also let Ctrl+wheel/Ctrl+=/− zoom the whole UI), so [webview.rs](src-tauri/src/webview.rs) turns on pinch alone at startup; `main.tsx` cancels every ctrl+wheel and `index.css` sets `touch-action: pan-x pan-y` so only the PDF viewer zooms.

Tauri capabilities are intentionally minimal (`core:default`, window `destroy`, dialog open/save); the asset protocol is limited to the library folder. Don't widen these without reason.
