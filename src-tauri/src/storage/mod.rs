//! Library storage: importing (hash + copy), renaming and deleting files, keeping the
//! database and the file on disk consistent. Pure, synchronous and unit-tested; commands
//! call these from blocking threads.

pub mod format;
pub mod naming;

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension};

use crate::db::documents::{self, DocumentRow};
use crate::db::{new_id, now_ms};
use crate::error::{AppError, AppResult};
use crate::paths::Paths;
use crate::pdf::worker::PdfProbe;
use format::{DocumentFormat, probe_office};
use naming::{file_name_for, name_key, sanitize_display_name, unique_name, validate_display_name};

#[derive(Debug)]
pub enum ImportOutcome {
    Imported(DocumentRow),
    Duplicate(DocumentRow),
}

/// Streams the file through BLAKE3 and returns the hex digest.
/// `blake3::Hasher::update_reader` already reads via an internal 64 KiB stack buffer,
/// so passing `File` directly avoids an extra `BufReader` allocation and copy.
pub fn hash_file(path: &Path) -> AppResult<String> {
    let mut hasher = blake3::Hasher::new();
    hasher.update_reader(File::open(path)?)?;
    Ok(hasher.finalize().to_hex().to_string())
}

/// Cheap sanity check before handing the file to PDFium: `%PDF-` within the first 1 KiB.
fn has_pdf_header(path: &Path) -> AppResult<bool> {
    let mut buf = [0u8; 1024];
    let mut file = File::open(path)?;
    let mut read = 0;
    while read < buf.len() {
        let n = file.read(&mut buf[read..])?;
        if n == 0 {
            break;
        }
        read += n;
    }
    Ok(buf[..read].windows(5).any(|w| w == b"%PDF-"))
}

fn conflict(file_name: &str) -> AppError {
    AppError::NameConflict(format!("A document named \"{file_name}\" already exists"))
}

/// Picks a free display name based on `base` (DB and disk).
fn free_name(
    conn: &Connection,
    paths: &Paths,
    base: &str,
    format: DocumentFormat,
) -> AppResult<String> {
    unique_name(base, |candidate| {
        Ok(
            documents::name_key_taken(conn, &name_key(candidate, format), None)?
                || paths
                    .document_file(&file_name_for(candidate, format))
                    .exists(),
        )
    })
}

/// Copies `src` into the library through the tmp dir so a crash never leaves a partial file
/// under its final name. Returns the destination path.
fn copy_into_library(paths: &Paths, src: &Path, file_name: &str) -> AppResult<PathBuf> {
    let staging = paths.tmp.join(format!("{}.part", new_id()));
    if let Err(e) = fs::copy(src, &staging) {
        let _ = fs::remove_file(&staging);
        return Err(e.into());
    }
    let dest = paths.document_file(file_name);
    if dest.exists() {
        let _ = fs::remove_file(&staging);
        return Err(conflict(file_name));
    }
    if let Err(e) = fs::rename(&staging, &dest) {
        let _ = fs::remove_file(&staging);
        return Err(e.into());
    }
    Ok(dest)
}

/// Moves a finished temp file to `dest`, replacing an existing file there (callers have
/// confirmed overwriting). On failure `tmp` is removed, so nothing half-written is left.
pub fn place_file(tmp: &Path, dest: &Path) -> AppResult<()> {
    // On Windows, rename fails if the destination exists, so remove it first.
    if dest.exists()
        && let Err(e) = fs::remove_file(dest)
    {
        let _ = fs::remove_file(tmp);
        return Err(e.into());
    }
    if let Err(e) = fs::rename(tmp, dest) {
        let _ = fs::remove_file(tmp);
        return Err(e.into());
    }
    Ok(())
}

fn file_metadata(src: &Path) -> AppResult<fs::Metadata> {
    let meta = fs::metadata(src).map_err(|_| AppError::FileMissing("File not found".into()))?;
    if !meta.is_file() {
        return Err(AppError::InvalidPdf("Not a file".into()));
    }
    Ok(meta)
}

/// Checks that `src` is a file with a `.pdf` extension and a PDF header.
fn check_pdf_file(src: &Path) -> AppResult<fs::Metadata> {
    let meta = file_metadata(src)?;
    let is_pdf = DocumentFormat::from_path(src) == Some(DocumentFormat::Pdf);
    if !is_pdf || !has_pdf_header(src)? {
        return Err(AppError::InvalidPdf("Not a PDF file".into()));
    }
    Ok(meta)
}

/// Checks that `src` is a file the library can hold (by extension; PDFs also by header,
/// Office files are checked when probed) and returns its metadata and format.
fn check_library_file(src: &Path) -> AppResult<(fs::Metadata, DocumentFormat)> {
    match DocumentFormat::from_path(src) {
        Some(DocumentFormat::Pdf) | None => Ok((check_pdf_file(src)?, DocumentFormat::Pdf)),
        Some(format) => Ok((file_metadata(src)?, format)),
    }
}

/// Opens a PDF from outside the library without importing it: the file stays where it is
/// and gets an external document row, so it can be annotated and filled like any other.
/// Opening the same path again reuses its row (and its edits), refreshed if the file changed.
pub fn open_external(
    conn: &Connection,
    probe: &dyn PdfProbe,
    src: &Path,
) -> AppResult<DocumentRow> {
    let meta = check_pdf_file(src)?;
    let src = plain_canonical(src);
    let path = src.to_string_lossy().into_owned();
    let hash = hash_file(&src)?;
    if let Some(existing) = documents::find_external_by_path(conn, &path)? {
        if existing.external_hash.as_deref() == Some(hash.as_str()) {
            return Ok(existing);
        }
        let info = probe.probe(&src)?;
        documents::refresh_external(
            conn,
            &existing.id,
            &hash,
            i64::from(info.page_count),
            meta.len() as i64,
        )?;
        return documents::get(conn, &existing.id);
    }
    let info = probe.probe(&src)?;
    let id = new_id();
    let (name_key, sentinel_hash) = documents::external_sentinels(&id);
    let display_name = src
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Untitled".into());
    let file_name = src
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| file_name_for(&display_name, DocumentFormat::Pdf));
    let now = now_ms();
    let row = DocumentRow {
        id,
        display_name,
        file_name,
        name_key,
        hash: sentinel_hash,
        page_count: i64::from(info.page_count),
        category_id: None,
        size_bytes: meta.len() as i64,
        parent_document_id: None,
        created_at: now,
        updated_at: now,
        external_path: Some(path),
        external_hash: Some(hash),
    };
    documents::insert(conn, &row)?;
    Ok(row)
}

/// Canonical path, without the `\\?\` prefix Windows adds (paths must stay comparable and
/// usable by the asset protocol).
fn plain_canonical(path: &Path) -> PathBuf {
    let Ok(canonical) = path.canonicalize() else {
        return path.to_path_buf();
    };
    let s = canonical.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with(r"UNC\") => PathBuf::from(rest),
        _ => canonical,
    }
}

/// Saves an external document into the library: copies its file in (the original stays
/// untouched) and turns the row into a library document, keeping its id, annotations and
/// form values. Fails with `AlreadyInLibrary` if the same content is already there.
pub fn adopt_external(
    conn: &Connection,
    paths: &Paths,
    id: &str,
    category_id: Option<&str>,
) -> AppResult<DocumentRow> {
    let row = documents::get(conn, id)?;
    let (Some(external), Some(hash)) = (&row.external_path, &row.external_hash) else {
        return Err(AppError::NotFound(
            "This PDF is already in the library.".into(),
        ));
    };
    let src = PathBuf::from(external);
    if !src.is_file() {
        return Err(AppError::FileMissing(
            "The file was moved or deleted, so it can't be saved to the library.".into(),
        ));
    }
    if hash_file(&src)? != *hash {
        return Err(AppError::FileMissing(
            "The file changed on disk since it was opened. Open it again to save it.".into(),
        ));
    }
    if let Some(existing) = documents::find_by_hash(conn, hash)? {
        return Err(AppError::AlreadyInLibrary(existing.id));
    }
    let format = DocumentFormat::Pdf;
    let display_name = free_name(
        conn,
        paths,
        &sanitize_display_name(&row.display_name),
        format,
    )?;
    let file_name = file_name_for(&display_name, format);
    let dest = copy_into_library(paths, &src, &file_name)?;
    if let Err(e) = documents::adopt_external(
        conn,
        id,
        &display_name,
        &file_name,
        &name_key(&display_name, format),
        category_id,
    ) {
        let _ = fs::remove_file(&dest);
        return Err(e);
    }
    documents::get(conn, id)
}

/// Moves an already-staged temp file (inside `paths.tmp`, same volume as `paths.library`)
/// into the library via atomic rename (no extra copy).
fn move_staged_into_library(paths: &Paths, staged: &Path, file_name: &str) -> AppResult<PathBuf> {
    let dest = paths.document_file(file_name);
    if dest.exists() {
        return Err(conflict(file_name));
    }
    fs::rename(staged, &dest)?;
    Ok(dest)
}

/// Imports one file (a PDF or an Office document) by copying it into the library.
/// Duplicates (same content hash) are reported, not re-imported.
pub fn import_file(
    conn: &Connection,
    paths: &Paths,
    probe: &dyn PdfProbe,
    src: &Path,
    category_id: Option<&str>,
    preferred_name: Option<&str>,
    parent_document_id: Option<&str>,
) -> AppResult<ImportOutcome> {
    import_inner(
        conn,
        paths,
        probe,
        src,
        category_id,
        preferred_name,
        parent_document_id,
        None,
        false,
    )
}

/// Imports a file that is already staged in `paths.tmp` (e.g. written by export, OCR,
/// organize, or backup restore) by renaming it directly into `paths.library` instead of
/// copying it a second time. Optionally reuses an already-computed BLAKE3 `known_hash`.
#[allow(clippy::too_many_arguments)]
pub fn import_staged_file(
    conn: &Connection,
    paths: &Paths,
    probe: &dyn PdfProbe,
    staged: &Path,
    category_id: Option<&str>,
    preferred_name: Option<&str>,
    parent_document_id: Option<&str>,
    known_hash: Option<String>,
) -> AppResult<ImportOutcome> {
    import_inner(
        conn,
        paths,
        probe,
        staged,
        category_id,
        preferred_name,
        parent_document_id,
        known_hash,
        true,
    )
}

#[allow(clippy::too_many_arguments)]
fn import_inner(
    conn: &Connection,
    paths: &Paths,
    probe: &dyn PdfProbe,
    src: &Path,
    category_id: Option<&str>,
    preferred_name: Option<&str>,
    parent_document_id: Option<&str>,
    known_hash: Option<String>,
    move_staged: bool,
) -> AppResult<ImportOutcome> {
    let (meta, format) = check_library_file(src)?;
    let hash = match known_hash {
        Some(h) => h,
        None => hash_file(src)?,
    };
    if let Some(existing) = documents::find_by_hash(conn, &hash)? {
        return Ok(ImportOutcome::Duplicate(existing));
    }

    let page_count = match format {
        DocumentFormat::Pdf => probe.probe(src)?.page_count,
        office => probe_office(src, office)?,
    };

    let stem = preferred_name
        .map(str::to_string)
        .or_else(|| src.file_stem().map(|s| s.to_string_lossy().into_owned()))
        .unwrap_or_default();
    let display_name = free_name(conn, paths, &sanitize_display_name(&stem), format)?;
    let file_name = file_name_for(&display_name, format);
    let dest = if move_staged {
        move_staged_into_library(paths, src, &file_name)?
    } else {
        copy_into_library(paths, src, &file_name)?
    };

    let now = now_ms();
    let row = DocumentRow {
        id: new_id(),
        name_key: name_key(&display_name, format),
        display_name,
        file_name,
        hash,
        page_count: i64::from(page_count),
        category_id: category_id.map(str::to_string),
        size_bytes: meta.len() as i64,
        parent_document_id: parent_document_id.map(str::to_string),
        created_at: now,
        updated_at: now,
        external_path: None,
        external_hash: None,
    };
    if let Err(e) = documents::insert(conn, &row) {
        let _ = fs::remove_file(&dest);
        return Err(e);
    }
    Ok(ImportOutcome::Imported(row))
}

/// Renames a document: file on disk first, then the DB; rolls the file back if the DB update
/// fails so the two never diverge.
pub fn rename_document(
    conn: &Connection,
    paths: &Paths,
    probe: &dyn PdfProbe,
    id: &str,
    new_name: &str,
) -> AppResult<DocumentRow> {
    let row = documents::get(conn, id)?;
    let name = validate_display_name(new_name)?;
    if name == row.display_name {
        return Ok(row);
    }
    let format = row.format();
    let key = name_key(&name, format);
    let file_name = file_name_for(&name, format);
    if documents::name_key_taken(conn, &key, Some(id))? {
        return Err(conflict(&file_name));
    }
    let old = paths.document_file(&row.file_name);
    let new = paths.document_file(&file_name);
    if !old.is_file() {
        return Err(AppError::FileMissing(
            "The file for this document is missing, so it can't be renamed.".into(),
        ));
    }
    // A stray file with that name (not ours): don't clobber it. Case-only renames are fine.
    if key != row.name_key && new.exists() {
        return Err(conflict(&file_name));
    }

    probe.release();
    fs::rename(&old, &new)?;
    if let Err(e) = documents::update_name(conn, id, &name, &file_name, &key) {
        let _ = fs::rename(&new, &old);
        return Err(e);
    }
    documents::get(conn, id)
}

/// Renames several documents atomically (all or nothing), allowing swaps such as A↔B.
pub fn batch_rename(
    conn: &mut Connection,
    paths: &Paths,
    probe: &dyn PdfProbe,
    items: &[(String, String)],
) -> AppResult<Vec<DocumentRow>> {
    struct Plan {
        id: String,
        name: String,
        file_name: String,
        key: String,
        old: PathBuf,
        new: PathBuf,
        staged: PathBuf,
    }

    let batch_ids: HashSet<&str> = items.iter().map(|(id, _)| id.as_str()).collect();
    if batch_ids.len() != items.len() {
        return Err(AppError::Internal("duplicate document in batch".into()));
    }
    let mut seen_keys = HashSet::new();
    let mut plans = Vec::new();
    let mut batch_old_keys = HashSet::new();
    for (id, new_name) in items {
        let row = documents::get(conn, id)?;
        batch_old_keys.insert(row.name_key.clone());
        let name = validate_display_name(new_name)
            .map_err(|e| AppError::InvalidName(format!("{}: {e}", row.display_name)))?;
        let format = row.format();
        let key = name_key(&name, format);
        let file_name = file_name_for(&name, format);
        if !seen_keys.insert(key.clone()) {
            return Err(AppError::NameConflict(format!(
                "Two documents would both be named \"{file_name}\""
            )));
        }
        let old = paths.document_file(&row.file_name);
        if !old.is_file() {
            return Err(AppError::FileMissing(format!(
                "The file for \"{}\" is missing",
                row.display_name
            )));
        }
        if name == row.display_name {
            continue;
        }
        plans.push(Plan {
            new: paths.document_file(&file_name),
            staged: paths.tmp.join(format!("{id}.renaming")),
            id: id.clone(),
            name,
            file_name,
            key,
            old,
        });
    }
    // Conflicts with documents (or stray files) outside the batch.
    {
        let mut owner_stmt = conn.prepare_cached("SELECT id FROM documents WHERE name_key = ?1")?;
        for p in &plans {
            let owner: Option<String> = owner_stmt.query_row([&p.key], |r| r.get(0)).optional()?;
            let taken_by_other = owner.as_deref().is_some_and(|id| id != p.id);
            let other_in_batch = owner
                .as_deref()
                .is_some_and(|other| batch_ids.contains(other));
            if taken_by_other && !other_in_batch {
                return Err(conflict(&p.file_name));
            }
            if !taken_by_other && p.new.exists() && !batch_old_keys.contains(&p.key) {
                return Err(conflict(&p.file_name));
            }
        }
    }
    if plans.is_empty() {
        return items
            .iter()
            .map(|(id, _)| documents::get(conn, id))
            .collect();
    }

    probe.release();
    // Phase 1: move everything aside; phase 2: move into final names. Undo on failure.
    let mut staged: Vec<&Plan> = Vec::new();
    let mut placed: Vec<&Plan> = Vec::new();
    let undo = |staged: &[&Plan], placed: &[&Plan]| {
        for p in placed {
            let _ = fs::rename(&p.new, &p.staged);
        }
        for p in staged {
            let _ = fs::rename(&p.staged, &p.old);
        }
    };
    for p in &plans {
        if let Err(e) = fs::rename(&p.old, &p.staged) {
            undo(&staged, &placed);
            return Err(e.into());
        }
        staged.push(p);
    }
    for p in &plans {
        if let Err(e) = fs::rename(&p.staged, &p.new) {
            undo(&staged, &placed);
            return Err(e.into());
        }
        placed.push(p);
    }

    let db_result = (|| -> AppResult<()> {
        let tx = conn.transaction()?;
        // Temporary keys first so swaps don't trip the UNIQUE constraint mid-way.
        {
            let mut tmp_stmt = tx.prepare_cached(
                "UPDATE documents SET name_key = '#renaming#' || id WHERE id = ?1",
            )?;
            for p in &plans {
                tmp_stmt.execute([&p.id])?;
            }
        }
        for p in &plans {
            documents::update_name(&tx, &p.id, &p.name, &p.file_name, &p.key)?;
        }
        tx.commit()?;
        Ok(())
    })();
    if let Err(e) = db_result {
        undo(&staged, &placed);
        return Err(e);
    }
    items
        .iter()
        .map(|(id, _)| documents::get(conn, id))
        .collect()
}

/// Deletes the library copy, its cached thumbnails and the DB row (annotations cascade).
pub fn delete_document(
    conn: &Connection,
    paths: &Paths,
    probe: &dyn PdfProbe,
    id: &str,
) -> AppResult<()> {
    let row = documents::get(conn, id)?;
    probe.release();
    match fs::remove_file(paths.document_file(&row.file_name)) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    remove_thumbnails(paths, &row.hash);
    documents::delete(conn, id)
}

/// Deletes several library copies, their cached thumbnails and their DB rows in one
/// batch: a single PDFium handle release, a single `thumbs/` directory scan, and one
/// SQLite transaction. Stops on the first I/O error (e.g. a file open in another program),
/// still cleaning up any files that were already removed.
pub fn delete_documents(
    conn: &mut Connection,
    paths: &Paths,
    probe: &dyn PdfProbe,
    ids: &[String],
) -> AppResult<()> {
    if ids.is_empty() {
        return Ok(());
    }
    let mut rows = Vec::with_capacity(ids.len());
    for id in ids {
        rows.push(documents::get(conn, id)?);
    }
    probe.release();
    let mut removed_ids = Vec::with_capacity(rows.len());
    let mut removed_hashes: HashSet<String> = HashSet::with_capacity(rows.len());
    let mut first_err: Option<AppError> = None;
    for row in rows {
        match fs::remove_file(paths.document_file(&row.file_name)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                first_err = Some(e.into());
                break;
            }
        }
        removed_ids.push(row.id);
        removed_hashes.insert(row.hash);
    }
    if !removed_hashes.is_empty() {
        remove_thumbnails_for_hashes(paths, &removed_hashes);
    }
    if !removed_ids.is_empty() {
        documents::delete_many(conn, &removed_ids)?;
    }
    match first_err {
        Some(err) => Err(err),
        None => Ok(()),
    }
}

pub fn thumbnail_path(paths: &Paths, hash: &str, page: u32, width: u32) -> PathBuf {
    paths.thumbs.join(format!("{hash}-p{page}-w{width}.jpg"))
}

pub fn office_thumbnail_path(paths: &Paths, hash: &str, ext: &str) -> PathBuf {
    paths.thumbs.join(format!("{hash}-office.{ext}"))
}

fn remove_thumbnails(paths: &Paths, hash: &str) {
    let prefix = format!("{hash}-");
    if let Ok(entries) = fs::read_dir(&paths.thumbs) {
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().starts_with(&prefix) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

fn remove_thumbnails_for_hashes(paths: &Paths, hashes: &HashSet<String>) {
    if let Ok(entries) = fs::read_dir(&paths.thumbs) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let lossy = name.to_string_lossy();
            if let Some((prefix, _)) = lossy.split_once('-')
                && hashes.contains(prefix)
            {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;
    use crate::pdf::worker::ProbeInfo;

    /// Pretends every file with a PDF header has 2 pages, unless it contains "/Encrypt".
    struct FakeProbe;
    impl PdfProbe for FakeProbe {
        fn probe(&self, path: &Path) -> AppResult<ProbeInfo> {
            let bytes = fs::read(path)?;
            if bytes.windows(8).any(|w| w == b"/Encrypt") {
                return Err(AppError::PasswordProtected("locked".into()));
            }
            Ok(ProbeInfo { page_count: 2 })
        }
        fn release(&self) {}
    }

    struct Env {
        _dir: tempfile::TempDir,
        src: PathBuf,
        paths: Paths,
        conn: Connection,
    }

    fn env() -> Env {
        let dir = tempfile::tempdir().unwrap();
        let paths = Paths::new(dir.path().join("data")).unwrap();
        let src = dir.path().join("src");
        fs::create_dir_all(&src).unwrap();
        Env {
            _dir: dir,
            src,
            paths,
            conn: open_in_memory().unwrap(),
        }
    }

    fn write_pdf(env: &Env, name: &str, body: &str) -> PathBuf {
        let p = env.src.join(name);
        fs::write(&p, format!("%PDF-1.7\n{body}\n%%EOF")).unwrap();
        p
    }

    fn import(env: &Env, path: &Path) -> AppResult<ImportOutcome> {
        import_file(&env.conn, &env.paths, &FakeProbe, path, None, None, None)
    }

    fn imported(outcome: AppResult<ImportOutcome>) -> DocumentRow {
        match outcome.unwrap() {
            ImportOutcome::Imported(row) => row,
            ImportOutcome::Duplicate(_) => panic!("unexpected duplicate"),
        }
    }

    #[test]
    fn import_copies_file_and_records_metadata() {
        let env = env();
        let src = write_pdf(&env, "Annual Report.PDF", "a");
        let row = imported(import(&env, &src));
        assert_eq!(row.display_name, "Annual Report");
        assert_eq!(row.file_name, "Annual Report.pdf");
        assert_eq!(row.page_count, 2);
        assert_eq!(row.hash, hash_file(&src).unwrap());
        let stored = env.paths.document_file(&row.file_name);
        assert_eq!(fs::read(&stored).unwrap(), fs::read(&src).unwrap());
        assert!(src.exists(), "the original is never moved");
        assert_eq!(
            fs::read_dir(&env.paths.tmp).unwrap().count(),
            0,
            "no staging leftovers"
        );
    }

    #[test]
    fn office_documents_keep_their_extension() {
        let env = env();
        let src = env.src.join("Q3 Deck.PPTX");
        format::tests::write_office(
            &src,
            DocumentFormat::Pptx,
            &[("ppt/slides/slide1.xml", b"<s/>")],
        );
        let deck = imported(import(&env, &src));
        assert_eq!(deck.file_name, "Q3 Deck.pptx");
        assert_eq!(deck.format(), DocumentFormat::Pptx);
        assert_eq!(deck.page_count, 1);

        // Same display name as a PDF: different files, so both are allowed.
        let pdf = imported(import(&env, &write_pdf(&env, "Q3 Deck.pdf", "x")));
        assert_eq!(pdf.display_name, "Q3 Deck");

        let renamed =
            rename_document(&env.conn, &env.paths, &FakeProbe, &deck.id, "Final.pptx").unwrap();
        assert_eq!(renamed.display_name, "Final");
        assert!(env.paths.document_file("Final.pptx").is_file());
        rename_document(&env.conn, &env.paths, &FakeProbe, &pdf.id, "final").unwrap();
    }

    #[test]
    fn rejects_files_that_arent_what_their_extension_says() {
        let env = env();
        let fake = env.src.join("notes.docx");
        fs::write(&fake, "plain text").unwrap();
        assert!(matches!(import(&env, &fake), Err(AppError::InvalidPdf(_))));
        let other = env.src.join("notes.txt");
        fs::write(&other, "plain text").unwrap();
        assert!(matches!(import(&env, &other), Err(AppError::InvalidPdf(_))));
        assert_eq!(fs::read_dir(&env.paths.library).unwrap().count(), 0);
    }

    #[test]
    fn import_detects_duplicates_by_content() {
        let env = env();
        let a = write_pdf(&env, "a.pdf", "same");
        let b = write_pdf(&env, "b.pdf", "same");
        let first = imported(import(&env, &a));
        match import(&env, &b).unwrap() {
            ImportOutcome::Duplicate(existing) => assert_eq!(existing.id, first.id),
            ImportOutcome::Imported(_) => panic!("expected duplicate"),
        }
        assert_eq!(documents::list(&env.conn).unwrap().len(), 1);
    }

    #[test]
    fn import_suffixes_clashing_names_case_insensitively() {
        let env = env();
        fs::create_dir_all(env.src.join("x")).unwrap();
        let a = write_pdf(&env, "Report.pdf", "1");
        let b = env.src.join("x/report.pdf");
        fs::write(&b, "%PDF-1.7\n2").unwrap();
        imported(import(&env, &a));
        let second = imported(import(&env, &b));
        assert_eq!(second.display_name, "report (2)");
    }

    #[test]
    fn import_rejects_non_pdfs_and_reports_probe_errors() {
        let env = env();
        let txt = env.src.join("notes.pdf");
        fs::write(&txt, "just text").unwrap();
        assert!(matches!(import(&env, &txt), Err(AppError::InvalidPdf(_))));

        let wrong_ext = write_pdf(&env, "doc.txt", "x");
        assert!(matches!(
            import(&env, &wrong_ext),
            Err(AppError::InvalidPdf(_))
        ));

        let locked = write_pdf(&env, "locked.pdf", "/Encrypt");
        assert!(matches!(
            import(&env, &locked),
            Err(AppError::PasswordProtected(_))
        ));

        let missing = env.src.join("nope.pdf");
        assert!(matches!(
            import(&env, &missing),
            Err(AppError::FileMissing(_))
        ));
        assert_eq!(fs::read_dir(&env.paths.library).unwrap().count(), 0);
    }

    #[test]
    fn rename_moves_file_and_updates_db() {
        let env = env();
        let row = imported(import(&env, &write_pdf(&env, "old.pdf", "x")));
        let renamed =
            rename_document(&env.conn, &env.paths, &FakeProbe, &row.id, " New name.pdf ").unwrap();
        assert_eq!(renamed.display_name, "New name");
        assert!(env.paths.document_file("New name.pdf").is_file());
        assert!(!env.paths.document_file("old.pdf").exists());
    }

    #[test]
    fn rename_case_only_change_works() {
        let env = env();
        let row = imported(import(&env, &write_pdf(&env, "report.pdf", "x")));
        let renamed =
            rename_document(&env.conn, &env.paths, &FakeProbe, &row.id, "Report").unwrap();
        assert_eq!(renamed.file_name, "Report.pdf");
        let on_disk: Vec<String> = fs::read_dir(&env.paths.library)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(on_disk, ["Report.pdf"]);
    }

    #[test]
    fn rename_rejects_conflicts_and_invalid_names() {
        let env = env();
        let a = imported(import(&env, &write_pdf(&env, "a.pdf", "1")));
        imported(import(&env, &write_pdf(&env, "b.pdf", "2")));
        assert!(matches!(
            rename_document(&env.conn, &env.paths, &FakeProbe, &a.id, "B"),
            Err(AppError::NameConflict(_))
        ));
        assert!(matches!(
            rename_document(&env.conn, &env.paths, &FakeProbe, &a.id, "bad/name"),
            Err(AppError::InvalidName(_))
        ));
        // A stray file in the library that isn't tracked also blocks the name.
        fs::write(env.paths.document_file("stray.pdf"), "x").unwrap();
        assert!(matches!(
            rename_document(&env.conn, &env.paths, &FakeProbe, &a.id, "stray"),
            Err(AppError::NameConflict(_))
        ));
        assert!(
            env.paths.document_file("a.pdf").is_file(),
            "unchanged after failures"
        );
    }

    #[test]
    fn rename_rolls_back_file_when_db_update_fails() {
        let env = env();
        let row = imported(import(&env, &write_pdf(&env, "keep.pdf", "x")));
        env.conn
            .execute_batch(
                "CREATE TRIGGER fail BEFORE UPDATE ON documents BEGIN SELECT RAISE(ABORT, 'boom'); END;",
            )
            .unwrap();
        let result = rename_document(&env.conn, &env.paths, &FakeProbe, &row.id, "changed");
        assert!(matches!(result, Err(AppError::Database(_))));
        assert!(env.paths.document_file("keep.pdf").is_file());
        assert!(!env.paths.document_file("changed.pdf").exists());
    }

    #[test]
    fn rename_of_missing_file_reports_it() {
        let env = env();
        let row = imported(import(&env, &write_pdf(&env, "gone.pdf", "x")));
        fs::remove_file(env.paths.document_file("gone.pdf")).unwrap();
        assert!(matches!(
            rename_document(&env.conn, &env.paths, &FakeProbe, &row.id, "other"),
            Err(AppError::FileMissing(_))
        ));
        assert!(row.into_dto(&env.paths).missing);
    }

    #[test]
    fn batch_rename_supports_swaps_and_is_atomic() {
        let mut env = env();
        let a = imported(import(&env, &write_pdf(&env, "A.pdf", "1")));
        let b = imported(import(&env, &write_pdf(&env, "B.pdf", "2")));
        let a_bytes = fs::read(env.paths.document_file("A.pdf")).unwrap();

        let rows = batch_rename(
            &mut env.conn,
            &env.paths,
            &FakeProbe,
            &[(a.id.clone(), "B".into()), (b.id.clone(), "A".into())],
        )
        .unwrap();
        assert_eq!(rows[0].display_name, "B");
        assert_eq!(rows[1].display_name, "A");
        assert_eq!(fs::read(env.paths.document_file("B.pdf")).unwrap(), a_bytes);

        // Duplicate targets within the batch are rejected and nothing changes.
        let err = batch_rename(
            &mut env.conn,
            &env.paths,
            &FakeProbe,
            &[(a.id.clone(), "Same".into()), (b.id.clone(), "same".into())],
        );
        assert!(matches!(err, Err(AppError::NameConflict(_))));
        assert_eq!(documents::get(&env.conn, &a.id).unwrap().display_name, "B");
    }

    #[test]
    fn batch_rename_rejects_names_taken_outside_batch() {
        let mut env = env();
        let a = imported(import(&env, &write_pdf(&env, "A.pdf", "1")));
        imported(import(&env, &write_pdf(&env, "C.pdf", "3")));
        let err = batch_rename(
            &mut env.conn,
            &env.paths,
            &FakeProbe,
            &[(a.id.clone(), "c".into())],
        );
        assert!(matches!(err, Err(AppError::NameConflict(_))));
    }

    #[test]
    fn delete_removes_file_thumbnails_and_row() {
        let env = env();
        let row = imported(import(&env, &write_pdf(&env, "del.pdf", "x")));
        let thumb = thumbnail_path(&env.paths, &row.hash, 0, 160);
        fs::write(&thumb, b"jpg").unwrap();
        delete_document(&env.conn, &env.paths, &FakeProbe, &row.id).unwrap();
        assert!(!env.paths.document_file("del.pdf").exists());
        assert!(!thumb.exists());
        assert!(documents::list(&env.conn).unwrap().is_empty());
    }

    #[test]
    fn external_documents_stay_out_of_the_library_until_adopted() {
        let env = env();
        let src = write_pdf(&env, "Outside.pdf", "ext");
        let row = open_external(&env.conn, &FakeProbe, &src).unwrap();
        assert!(row.is_external());
        assert_eq!(row.display_name, "Outside");
        assert_eq!(row.content_hash(), hash_file(&src).unwrap());
        assert!(documents::list(&env.conn).unwrap().is_empty());
        assert_eq!(fs::read_dir(&env.paths.library).unwrap().count(), 0);
        let dto = row.clone().into_dto(&env.paths);
        assert!(dto.external && !dto.missing);

        // Same path again: same row.
        let again = open_external(&env.conn, &FakeProbe, &src).unwrap();
        assert_eq!(again.id, row.id);

        // A library document with the same name doesn't clash.
        fs::create_dir_all(env.src.join("lib")).unwrap();
        imported(import(&env, &write_pdf(&env, "lib/Outside.pdf", "other")));

        let adopted = adopt_external(&env.conn, &env.paths, &row.id, None).unwrap();
        assert_eq!(adopted.id, row.id);
        assert!(!adopted.is_external());
        assert_eq!(adopted.display_name, "Outside (2)");
        assert_eq!(adopted.hash, hash_file(&src).unwrap());
        assert!(env.paths.document_file(&adopted.file_name).is_file());
        assert!(src.is_file(), "the original stays");
        assert_eq!(documents::list(&env.conn).unwrap().len(), 2);
        assert!(documents::list_external(&env.conn).unwrap().is_empty());
    }

    #[test]
    fn adopting_content_already_in_the_library_is_refused() {
        let env = env();
        let lib = imported(import(&env, &write_pdf(&env, "a.pdf", "same")));
        let ext = open_external(&env.conn, &FakeProbe, &write_pdf(&env, "b.pdf", "same")).unwrap();
        match adopt_external(&env.conn, &env.paths, &ext.id, None) {
            Err(AppError::AlreadyInLibrary(id)) => assert_eq!(id, lib.id),
            other => panic!("expected AlreadyInLibrary, got {other:?}"),
        }
        assert!(documents::get(&env.conn, &ext.id).unwrap().is_external());
    }

    #[test]
    fn purging_external_documents_cascades() {
        let env = env();
        let ext = open_external(&env.conn, &FakeProbe, &write_pdf(&env, "x.pdf", "x")).unwrap();
        env.conn
            .execute(
                "INSERT INTO form_values (document_id, field_name, data, updated_at) VALUES (?1, 'f', '{}', 0)",
                [&ext.id],
            )
            .unwrap();
        assert_eq!(documents::delete_externals(&env.conn).unwrap(), 1);
        let left: i64 = env
            .conn
            .query_row("SELECT COUNT(*) FROM form_values", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn delete_tolerates_already_missing_file() {
        let env = env();
        let row = imported(import(&env, &write_pdf(&env, "x.pdf", "x")));
        fs::remove_file(env.paths.document_file("x.pdf")).unwrap();
        delete_document(&env.conn, &env.paths, &FakeProbe, &row.id).unwrap();
        assert!(documents::list(&env.conn).unwrap().is_empty());
    }

    #[test]
    fn delete_documents_batches_files_thumbs_and_rows() {
        let mut env = env();
        let a = imported(import(&env, &write_pdf(&env, "a.pdf", "aaa")));
        let b = imported(import(&env, &write_pdf(&env, "b.pdf", "bbb")));
        let keep = imported(import(&env, &write_pdf(&env, "keep.pdf", "ccc")));

        let ta = thumbnail_path(&env.paths, &a.hash, 0, 240);
        let tb = thumbnail_path(&env.paths, &b.hash, 0, 240);
        let tkeep = thumbnail_path(&env.paths, &keep.hash, 0, 240);
        fs::write(&ta, b"jpg").unwrap();
        fs::write(&tb, b"jpg").unwrap();
        fs::write(&tkeep, b"jpg").unwrap();

        delete_documents(
            &mut env.conn,
            &env.paths,
            &FakeProbe,
            &[a.id.clone(), b.id.clone()],
        )
        .unwrap();

        assert!(!env.paths.document_file(&a.file_name).exists());
        assert!(!env.paths.document_file(&b.file_name).exists());
        assert!(env.paths.document_file(&keep.file_name).exists());
        assert!(!ta.exists());
        assert!(!tb.exists());
        assert!(tkeep.exists());

        let remaining = documents::list(&env.conn).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, keep.id);
    }

    #[test]
    fn into_dtos_detects_present_and_missing_library_files() {
        let env = env();
        let present = imported(import(&env, &write_pdf(&env, "present.pdf", "p")));
        let missing = imported(import(&env, &write_pdf(&env, "missing.pdf", "m")));
        fs::remove_file(env.paths.document_file(&missing.file_name)).unwrap();

        let rows = documents::list(&env.conn).unwrap();
        let dtos = documents::into_dtos(rows, &env.paths);
        let by_id: std::collections::HashMap<_, _> =
            dtos.into_iter().map(|d| (d.id.clone(), d)).collect();
        assert!(!by_id[&present.id].missing);
        assert!(by_id[&missing.id].missing);
    }
}
