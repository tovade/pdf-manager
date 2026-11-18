<p align="center"><img src="assets/logo.svg" width="96" alt="PDFShelf logo"></p>

# PDFShelf

A local-first desktop app to import, organize, rename and annotate PDFs. Everything stays on your machine: no accounts, no network calls.

- **Library:** categories (color, icon, drag to reorder), a grid or list view with thumbnails, search, multi-select, and drag-and-drop from your file manager or onto categories.
- **Renaming:** inline (F2 or double-click) with live validation, or batch renaming with patterns such as `{name}-{n:3}` and a preview.
- **Viewer:** handles large documents smoothly (only nearby pages are rendered), zoom and fit width/page, page thumbnails, and tabs.
- **Annotations:** pen (pressure-sensitive), highlighter, text boxes, rectangles, ellipses, lines, arrows and an eraser, with undo/redo and autosave. They're stored separately from the file, so **the original PDF is never modified**.
- **Export:** writes a new PDF with the annotations drawn into the pages, as vector shapes and real, searchable text. Use **Export copy…** or **Save as new version**.
- **Organize pages:** reorder (drag), rotate and remove pages, or merge several PDFs. The result is saved as a new PDF, and annotations move with their pages. A form in the first PDF stays fillable with your values; forms in the other PDFs are flattened with their values. You can choose to replace the original(s).
- **Form filling:** fill in a PDF's text fields (including comb fields), checkboxes, radio buttons and drop-downs right in the viewer (with the select tool), shown in the PDF's own font and style. Standard Acrobat number/percent/date/phone formats, input filters and totals (sum, average, …) work, and so do **Reset form** buttons. Signature fields take a drawn signature (visual only, not a certified digital signature). Undo/redo covers form values and annotations together. Values autosave next to the document, and the original stays unchanged. On export, fields are flattened into the page by default, or kept fillable with the values filled in (**Keep form fields fillable** in the Export menu).
- **OCR:** **Make searchable (OCR)** recognizes the text of scanned PDFs on your computer and saves a searchable copy ("Name (OCR)") that looks exactly like the original. You can now select, copy and search its text. Pages that already have text are left alone.
- **Backups:** one file with every PDF, category, annotation and form value. Restoring merges into your library.

Built with Tauri v2 (Rust) and React + TypeScript, Tailwind CSS v4, shadcn/ui, pdf.js for viewing, PDFium for thumbnails, validation and export, and [ocrs](https://github.com/robertknight/ocrs) for text recognition.

## Prerequisites

|                       | Windows                                                                                                 | macOS                                              | Linux                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------- |
| Rust (stable, ≥ 1.85) | [rustup](https://rustup.rs)                                                                             | rustup                                             | rustup                                |
| Bun (≥ 1.2)           | `powershell -c "irm bun.sh/install.ps1 \| iex"`                                                         | `curl -fsSL https://bun.sh/install \| bash`        | same as macOS                         |
| System deps           | Microsoft C++ Build Tools ("Desktop development with C++") and WebView2 (preinstalled on Windows 10/11) | Xcode Command Line Tools: `xcode-select --install` | WebKitGTK 4.1 and friends (see below) |

Linux (Debian/Ubuntu):

```sh
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev \
  libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

For Fedora, Arch and others, see the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

## Setup

```sh
bun install
bun run fetch-pdfium      # downloads the PDFium library for your OS/CPU into src-tauri/resources/pdfium
bun run fetch-ocr-models  # downloads the OCR models (~12 MB) into src-tauri/resources/ocr
```

These two are the **only** steps that touch the network; the app itself never does. The OCR models are needed for "Make searchable (OCR)" and its tests; everything else works without them. It downloads a pinned build from [bblanchon/pdfium-binaries](https://github.com/bblanchon/pdfium-binaries) that matches the `pdfium-render` version. To prepare another platform (for example in CI), pass `--target=win-x64|win-arm64|mac-x64|mac-arm64|linux-x64|linux-arm64`.

## Develop

```sh
bun tauri dev
```

This starts Vite on port 1420 and launches the app with hot reload. Rust changes rebuild and restart the app automatically.

TypeScript bindings for every backend command (`src/bindings.ts`) are generated by [tauri-specta](https://github.com/specta-rs/tauri-specta) on each debug run. To regenerate them without launching the app:

```sh
cd src-tauri && cargo test export_bindings
```

## Build

```sh
bun tauri build
```

Installers end up in `src-tauri/target/release/bundle/`:

- **Windows:** `.msi` and `.exe` (NSIS)
- **macOS:** `.app` and `.dmg`. For distribution, sign and notarize; the bundled `libpdfium.dylib` lives in `Contents/Resources/pdfium/` and is signed with the app.
- **Linux:** `.deb`, `.rpm` and `.AppImage`

Run `fetch-pdfium` for the target platform before building. The PDFium library is bundled as a Tauri resource.

## Checks and tests

```sh
bun run typecheck         # strict TypeScript
bun run lint              # ESLint (typescript-eslint strict, no `any`)
bun run format:check      # Prettier
bun run test              # Vitest: annotation geometry, text layout, hit-testing, undo/redo, names, batch rename…
bun run check:rust        # cargo fmt --check, clippy -D warnings, cargo test
bun run verify-export     # export a sample and re-open it with pdf.js (an independent parser)
```

The Rust tests cover:

- name validation
- import and duplicate detection
- rename and batch rename, including undoing the file rename when the database update fails, and swapping two names
- delete and missing-file handling
- migrations
- an **export round trip**: annotations are drawn into a PDF whose original content leaves the drawing state altered, then the result is rendered back. Pixel colors are checked at the positions the frontend's coordinate math predicts, on both normal and rotated pages, and the text is extracted again, including non-Latin characters.

> On Windows, if the dev app is running it locks `pdfium.dll` in `target/debug`. Run Rust checks with a separate target dir: `CARGO_TARGET_DIR=target/check cargo clippy`.

Test data for manual and performance testing (500 PDFs, a 300-page document, rotated pages, corrupt files):

```sh
bun run fixtures          # writes fixtures/generated/
```

## Where your data lives

| OS      | Location                                             |
| ------- | ---------------------------------------------------- |
| Windows | `%APPDATA%\com.tovade.pdfshelf\`                     |
| macOS   | `~/Library/Application Support/com.tovade.pdfshelf/` |
| Linux   | `~/.local/share/com.tovade.pdfshelf/`                |

Inside it:

- `library/`: your PDFs, named `<display name>.pdf`. Renaming in the app renames the file, so the folder always matches what you see.
- `pdfshelf.sqlite3`: categories, document metadata and annotations.
- `thumbs/`: a thumbnail cache (safe to delete).

Importing **copies** files into the library (duplicates are detected by content hash). Deleting removes only the library's copy.

### Backups

**Back up library…** (the ⋮ menu at the bottom of the sidebar) writes everything to one `.pdfshelf-backup` file: every PDF, the categories and all annotations. It's a zip file:

- `manifest.json`: format version, app version and counts.
- `data.json`: categories, document metadata and annotations.
- `files/<document id>.pdf`: the PDFs, stored uncompressed.

**Restore from backup…** merges a backup into the current library and never removes or overwrites anything. PDFs you already have (same content) are skipped. Categories are matched by id, then by name. Annotations are added only if they aren't already there. Each file's content hash is checked, so a damaged entry is reported and the rest still restores.

## Architecture

```
src/                      React + TypeScript frontend
  features/library/       sidebar, grid/list, import, drag & drop, rename, context menu
  features/viewer/        pdf.js viewer (only pages near the viewport are rendered), tabs, export menu
  features/annotations/   overlay, tools, geometry, undo/redo history, autosave
  features/organizer/     page organizer / merge dialog
  features/forms/         form fields: parsing pdf.js widgets, overlay controls, layout, autosave
  bindings.ts             generated command and type bindings (tauri-specta)
src-tauri/src/            Rust backend
  commands/               typed Tauri commands (errors serialized as { kind, message })
  db/                     SQLite (rusqlite) and migrations
  storage/                import/copy/hash, rename, delete; file names kept in sync with the database
  backup/                 whole-library backup to one zip file, and merge-restore
  organize.rs             new document from pages of other documents; copies their annotations
  ocr.rs, searchable.rs   text recognition (ocrs) and the "make searchable" pipeline
  pdf/                    PDFium worker thread: validation, thumbnails, export, page composing, OCR text layer
  protocol.rs             thumb:// scheme: lazily rendered, cached thumbnails
```

- **Annotations** are stored per page in **PDF user space** (points, origin at the bottom-left of the unrotated page), so they don't depend on zoom or rotation.
- **On screen**, each page gets an SVG overlay whose transform maps user space to the display. Text is laid out with the bundled Noto Sans font, and the wrapped lines are saved.
- **On export**, the backend draws the same geometry with PDFium: filled outlines for pen strokes, paths for shapes, a multiply-blended stroke for the highlighter, and embedded-font text objects rotated to read upright.
- **Organizing pages** builds a new PDF by copying pages with PDFium and turning them with `/Rotate`. Rotation doesn't change a page's user space, so annotations are copied as they are and turn along with the page.
- **PDFium** isn't thread-safe, so it runs on one dedicated worker thread. Every command runs off the UI thread.
- **Permissions:** the app requests only `core:default`, the window `destroy` permission (to save before closing), and the dialog plugin's open/save. The asset protocol is limited to the library folder.

- **Form fields** are read with pdf.js and filled through the app's own controls laid over the page. Entered values go into pdf.js's annotation storage, and pages render with it, so filled fields are drawn by pdf.js in the PDF's own appearance. Formats, input filters and calculations use Acrobat's built-in functions (`AFNumber_Format`, `AFSimple_Calculate`, …), which are parsed, never executed; other scripts are ignored. On export, PDFium's form engine (the one Chrome's viewer uses, reached through raw calls in `pdf/raw.rs`) writes the values into the real fields, which regenerates their appearance, and then flattens them unless the copy should stay fillable. Fields it can't fill, and drawn signatures, are drawn with the same shapes as annotations instead.
- **Organizing a PDF with a form** edits that PDF in place (moving and deleting pages with PDFium), so its form is kept. Pages from other PDFs, and repeated pages, come from copies whose forms were flattened with their values.

- **OCR** renders each page with PDFium (on the worker thread) and recognizes it with ocrs (on the command's own thread, so thumbnails keep rendering). Each word goes back into a copy of the PDF as invisible text, sized to the word's box: PDFium's pixel-to-page conversion handles rotated pages. Pages that already have text are skipped, one document is recognized at a time, and it can be cancelled between pages. ocrs reads Latin-script text (English and other European languages).

## Licenses

PDFShelf code: no license file yet (add one before distributing). Bundled third-party components:

- [PDFium](https://pdfium.googlesource.com/pdfium/): BSD-3-Clause / Apache-2.0
- [pdf.js](https://github.com/mozilla/pdf.js): Apache-2.0
- [Noto Sans](https://notofonts.github.io/): SIL Open Font License 1.1 (`assets/fonts/OFL.txt`)
- [ocrs](https://github.com/robertknight/ocrs): MIT / Apache-2.0. The bundled text detection and recognition models come from the same project; check their terms before distributing.
