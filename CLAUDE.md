# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

PDFShelf: a local-first Tauri v2 desktop app (Rust backend + React 19/TypeScript frontend) for importing, organizing, renaming and annotating PDFs. The package manager is **Bun**.

## Commands

```sh
bun install
bun run fetch-pdfium        # one-time: downloads PDFium into src-tauri/resources/pdfium (only network step)
bun tauri dev               # Vite on :1420 + the app, with hot reload
bun tauri build             # installers in src-tauri/target/release/bundle/

bun run typecheck           # tsc for the app and node configs
bun run lint                # ESLint (typescript-eslint strict, no `any`)
bun run format:check        # Prettier (with tailwind plugin)
bun run test                # Vitest, src/**/*.test.ts, node environment
bunx vitest run src/features/annotations/geometry.test.ts   # single test file
bunx vitest run -t "name of test"                            # single test by name
bun run check:rust          # cargo fmt --check, clippy -D warnings, cargo test
cd src-tauri && cargo test <name>                            # single Rust test
bun run verify-export       # export a sample PDF in Rust, re-parse it with pdf.js
bun run fixtures            # generate test PDFs into fixtures/generated/
```

On Windows, a running dev app locks `pdfium.dll` in `target/debug`; run Rust checks with a separate target dir: `CARGO_TARGET_DIR=target/check cargo clippy`.

## Architecture

### Frontend ↔ backend contract
- [src/bindings.ts](src/bindings.ts) is **generated** by tauri-specta — never edit it by hand. It is regenerated on every debug run or with `cd src-tauri && cargo test export_bindings`.
- Adding a backend command: write it in `src-tauri/src/commands/`, register it in `collect_commands!` in [src-tauri/src/lib.rs](src-tauri/src/lib.rs), then regenerate bindings.
- The frontend imports commands/types via [src/lib/api.ts](src/lib/api.ts) (re-exports `commands` and types; `errorMessage()` for display).
- Errors are `AppError` ([src-tauri/src/error.rs](src-tauri/src/error.rs)), serialized as `{ kind, message }` with camelCase kinds so the UI can branch (e.g. `invalidName`, `nameConflict`, `fileInUse`).

### Frontend state
- Server data goes through TanStack Query hooks in [src/lib/queries.ts](src/lib/queries.ts) (`queryKeys` for documents, categories, annotations per doc).
- UI/client state lives in Zustand stores in `src/stores/` (selection, viewer tabs, UI, library dialogs/rename).
- Annotations have their own Zustand store ([store.ts](src/features/annotations/store.ts)) with command-based undo/redo ([history.ts](src/features/annotations/history.ts)) and module-level debounced autosave with retries ([autosave.ts](src/features/annotations/autosave.ts)) that flushes on window blur and before close — saves must survive a tab closing.
- UI components in `src/components/ui/` are shadcn/ui (Tailwind v4); path alias `@` → `src`.

### Backend (`src-tauri/src/`)
- `AppState` ([state.rs](src-tauri/src/state.rs)) holds two SQLite connections: `db()` (writer) and `read_db()` (reader, WAL) so listing/thumbnails aren't blocked by long imports. Migrations are in `db/migrations/`.
- `storage/` keeps library files in sync with the database: files are stored as `<display name>.pdf`, so renaming in-app renames the file on disk (with rollback if the DB update fails). Imports copy files and dedupe by content hash.
- **PDFium is not thread-safe**: all PDF work (probe/validation, thumbnails, export) runs as jobs on a single worker thread ([pdf/worker.rs](src-tauri/src/pdf/worker.rs)). The worker keeps the last doc open briefly — call `PdfWorker::release()` before renaming/deleting files, or Windows will refuse with a sharing violation. `PdfProbe` trait exists so storage logic is testable without PDFium.
- `protocol.rs` serves the `thumb://` scheme: lazily rendered thumbnails cached by content hash (renames don't invalidate).
- Viewing uses pdf.js on the frontend; PDFium (backend) is used only for thumbnails, validation and export.

### Annotations coordinate model
- Annotations are stored per page in **PDF user space** (points, origin bottom-left of the *unrotated* page), independent of zoom/rotation.
- On screen, each page has an SVG overlay whose transform maps user space to display. Text is laid out with the bundled Noto Sans ([assets/fonts](assets/fonts)) and the wrapped lines are saved, so export matches the screen.
- On export, Rust redraws the same geometry with PDFium (pen = filled outlines via perfect-freehand, highlighter = multiply blend, text = embedded-font text objects rotated upright). **The original PDF is never modified** — export writes a new file. Frontend geometry/text-layout changes must stay consistent with `pdf/export.rs`; the Rust export round-trip test checks pixel positions predicted by the frontend math, including rotated pages.

### Security
Tauri capabilities are intentionally minimal (`core:default`, window `destroy`, dialog open/save); the asset protocol is limited to the library folder. Don't widen these without reason.
