//! Organizing pages without losing forms (runs on the PDFium worker thread).
//!
//! When the first source PDF has a form, it's used as the base document: its pages are
//! reordered, rotated and deleted *in place*, so its form (AcroForm) stays intact and
//! fillable. Pages from other PDFs (and repeated pages) are imported from copies whose forms
//! were flattened with their saved values, so what they show is kept. When the first source
//! has no form, the regular compose path builds a new document, again from flattened copies
//! of any source that has a form.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use pdfium_render::prelude::Pdfium;

use super::compose::{ComposePage, compose};
use super::form_fill::{FormFill, fill};
use super::raw::RawDoc;
use crate::db::new_id;
use crate::error::{AppError, AppResult};

/// Removes the temp files it holds when dropped.
struct TempFiles(Vec<PathBuf>);

impl Drop for TempFiles {
    fn drop(&mut self) {
        for f in &self.0 {
            let _ = std::fs::remove_file(f);
        }
    }
}

/// A flattened-with-values copy of `source` in `tmp_dir`, or `source` itself if it has no
/// form.
fn flattened(
    pdfium: &Pdfium,
    source: &Path,
    fills: &[FormFill],
    tmp_dir: &Path,
    temps: &mut TempFiles,
) -> AppResult<PathBuf> {
    let tmp = tmp_dir.join(format!("{}.pdf", new_id()));
    temps.0.push(tmp.clone());
    Ok(match fill(pdfium, source, &tmp, fills, true)? {
        Some(_) => tmp,
        None => source.to_path_buf(),
    })
}

/// Writes the organized PDF to `dest`. `fills` holds each source's saved form values (by
/// path). Returns true if the first source's form was kept (fillable) in the result.
pub fn organize(
    pdfium: &Pdfium,
    pages: &[ComposePage],
    fills: &HashMap<PathBuf, Vec<FormFill>>,
    tmp_dir: &Path,
    dest: &Path,
) -> AppResult<bool> {
    let Some(first) = pages.first() else {
        return Err(AppError::Internal("no pages to save".into()));
    };
    let no_fills = Vec::new();
    let fills_for = |p: &Path| fills.get(p).unwrap_or(&no_fills);
    let mut temps = TempFiles(Vec::new());

    let base = RawDoc::open(pdfium, &first.source)?;
    if !base.has_form() {
        drop(base);
        // No form to keep: compose a new document from flattened copies.
        let mut copies: HashMap<&Path, PathBuf> = HashMap::new();
        let mut substituted = Vec::with_capacity(pages.len());
        for p in pages {
            if !copies.contains_key(p.source.as_path()) {
                let copy = flattened(pdfium, &p.source, fills_for(&p.source), tmp_dir, &mut temps)?;
                copies.insert(p.source.as_path(), copy);
            }
            substituted.push(ComposePage {
                source: copies[p.source.as_path()].clone(),
                ..p.clone()
            });
        }
        compose(pdfium, &substituted, dest)?;
        return Ok(false);
    }

    let base_count = base.page_count();
    // Which output pages are the base's own pages (first use of each), kept in place.
    let mut used: HashSet<u32> = HashSet::new();
    let native: Vec<bool> = pages
        .iter()
        .map(|p| p.source == first.source && p.page_index < base_count && used.insert(p.page_index))
        .collect();

    // Import every other page at the end, from flattened copies.
    let mut copies: HashMap<&Path, RawDoc<'_>> = HashMap::new();
    let mut current: Vec<i32> = Vec::with_capacity(pages.len());
    let mut appended = base_count as i32;
    for (p, &is_native) in pages.iter().zip(&native) {
        if is_native {
            current.push(p.page_index as i32);
            continue;
        }
        if !copies.contains_key(p.source.as_path()) {
            let copy = flattened(pdfium, &p.source, fills_for(&p.source), tmp_dir, &mut temps)?;
            copies.insert(p.source.as_path(), RawDoc::open(pdfium, &copy)?);
        }
        let src = &copies[p.source.as_path()];
        if p.page_index >= src.page_count() {
            return Err(AppError::NotFound(format!(
                "Page {} doesn't exist in the source PDF.",
                p.page_index + 1
            )));
        }
        base.import_pages(src, &[p.page_index as i32], appended as u32)?;
        current.push(appended);
        appended += 1;
    }

    // Bring the pages into the requested order at the front, then drop everything after.
    base.move_pages(&current, 0)?;
    for index in (pages.len() as u32..base.page_count()).rev() {
        base.delete_page(index);
    }
    for (i, p) in pages.iter().enumerate() {
        if p.rotate.rem_euclid(360) != 0 {
            let page = base.page(i as u32)?;
            page.set_rotation(page.rotation() + p.rotate);
        }
    }
    base.save(dest)?;
    Ok(true)
}
