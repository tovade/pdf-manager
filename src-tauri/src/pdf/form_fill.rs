//! Writes saved form values into a copy of a PDF using PDFium's own form engine (the one
//! Chrome's viewer uses), so each field gets its real value and an appearance in its own
//! font, and stays fillable. Optionally flattens every field into the page content.
//! Runs on the PDFium worker thread.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use pdfium_render::prelude::Pdfium;

use super::raw::{
    ANNOT_WIDGET, FIELD_CHECKBOX, FIELD_COMBO, FIELD_LIST, FIELD_RADIO, FIELD_TEXT, RawAnnot,
    RawDoc, RawForm, RawPage,
};
use crate::db::forms::FormValue;
use crate::error::AppResult;

/// A value to write into the field named `field_name`.
#[derive(Debug, Clone)]
pub struct FormFill {
    pub field_name: String,
    pub value: FormValue,
    /// Text as displayed (e.g. "$1,234.50" for a formatted number). Used when flattening,
    /// since PDFium doesn't run the PDF's formatting scripts.
    pub display: Option<String>,
}

/// Applies one value to one widget. Returns false if it couldn't (e.g. wrong field type).
fn apply(
    form: &RawForm<'_>,
    page: &RawPage<'_>,
    annot: &RawAnnot<'_>,
    fill: &FormFill,
    flatten: bool,
) -> bool {
    match (form.field_type(annot), &fill.value) {
        (FIELD_TEXT, FormValue::Text { value }) => {
            let text = if flatten {
                fill.display.as_deref().unwrap_or(value)
            } else {
                value
            };
            if !form.focus(annot) {
                return false;
            }
            form.replace_text(page, text);
            form.blur();
            true
        }
        (FIELD_CHECKBOX, FormValue::Checkbox { checked }) => {
            if form.is_checked(annot) != *checked {
                form.press(page, annot);
            }
            form.is_checked(annot) == *checked
        }
        (FIELD_RADIO, FormValue::Radio { selected }) => {
            let mine = selected.as_deref() == Some(form.export_value(annot).as_str());
            if mine {
                if !form.is_checked(annot) {
                    form.press(page, annot);
                }
                form.is_checked(annot)
            } else {
                // Selecting a sibling turns this one off. But a group can't be cleared by
                // clicking, so "nothing selected" over a checked button is reported (and drawn).
                selected.is_some() || !form.is_checked(annot)
            }
        }
        (FIELD_COMBO | FIELD_LIST, FormValue::Choice { indices, .. }) => {
            if !form.focus(annot) {
                return false;
            }
            let count = form.option_count(annot);
            let mut ok = true;
            if form.field_type(annot) == FIELD_LIST {
                for i in 0..count {
                    form.set_option(page, i, false);
                }
            }
            for &i in indices.iter().filter(|&&i| i < count) {
                ok &= form.set_option(page, i, true);
            }
            form.blur();
            ok && !indices.is_empty()
        }
        _ => false,
    }
}

/// Writes `fills` into a copy of `source` at `dest`, flattening all form fields if
/// `flatten`. Returns the names of fields it couldn't fill (missing, wrong type, or a radio
/// group that would need clearing; the caller draws those instead), or `None` if the PDF
/// has no form, in which case nothing is written.
pub fn fill(
    pdfium: &Pdfium,
    source: &Path,
    dest: &Path,
    fills: &[FormFill],
    flatten: bool,
) -> AppResult<Option<Vec<String>>> {
    let doc = RawDoc::open(pdfium, source)?;
    if !doc.has_form() {
        return Ok(None);
    }
    let wanted: HashMap<&str, &FormFill> =
        fills.iter().map(|f| (f.field_name.as_str(), f)).collect();
    let mut filled: HashSet<&str> = HashSet::new();
    let mut failed: HashSet<&str> = HashSet::new();
    {
        let form = RawForm::new(&doc)?;
        for index in 0..doc.page_count() {
            let page = doc.page(index)?;
            {
                form.attach(&page);
                if !wanted.is_empty() {
                    for a in 0..page.annot_count() {
                        let Some(annot) = page.annot(a) else { continue };
                        if annot.subtype() != ANNOT_WIDGET {
                            continue;
                        }
                        let name = form.field_name(&annot);
                        let Some((&key, fill)) = wanted.get_key_value(name.as_str()) else {
                            continue;
                        };
                        if apply(&form, &page, &annot, fill, flatten) {
                            filled.insert(key);
                        } else {
                            failed.insert(key);
                        }
                    }
                    form.blur();
                }
            }
            if flatten {
                page.flatten();
            }
            form.detach(&page);
        }
        // The form environment is closed here, before saving and closing the document.
    }
    doc.save(dest)?;
    Ok(Some(
        fills
            .iter()
            .map(|f| f.field_name.as_str())
            .filter(|n| failed.contains(n) || !filled.contains(n))
            .map(str::to_string)
            .collect(),
    ))
}
