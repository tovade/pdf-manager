//! A small safe wrapper over raw PDFium calls that pdfium-render doesn't expose: the
//! interactive form engine (filling fields the way a viewer does, which regenerates their
//! appearance in the field's own font), moving/deleting/importing pages within a document,
//! flattening, and saving. All `unsafe` code for these lives here.
//!
//! Only used on the PDFium worker thread (PDFium isn't thread-safe). Handles are closed in
//! `Drop`, and borrow their parent, so a page can't outlive its document and a form
//! environment can't outlive the document it was opened for.

use std::ffi::c_void;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Seek, Write};
use std::os::raw::{c_int, c_uchar, c_ulong};
use std::path::Path;

use pdfium_render::prelude::*;

use crate::error::{AppError, AppResult};

/// Constants from PDFium's public headers (not re-exported by pdfium-render).
pub const ANNOT_WIDGET: i32 = 20;
pub const FIELD_CHECKBOX: c_int = 2;
pub const FIELD_RADIO: c_int = 3;
pub const FIELD_COMBO: c_int = 4;
pub const FIELD_LIST: c_int = 5;
pub const FIELD_TEXT: c_int = 6;
const FLAT_PRINT: c_int = 1;
const NO_INCREMENTAL: FPDF_DWORD = 2;
const ERR_PASSWORD: c_ulong = 4;

type Bindings<'a> = &'a dyn PdfiumLibraryBindings;

/// Reads a UTF-16 string from a PDFium "get string" call (called once for the length,
/// then with a buffer). `len` is in bytes, including the terminating NUL.
fn read_wide(get: impl Fn(*mut FPDF_WCHAR, c_ulong) -> c_ulong) -> String {
    let len = get(std::ptr::null_mut(), 0) as usize;
    if len <= 2 {
        return String::new();
    }
    let mut buf = vec![0u16; len / 2];
    get(buf.as_mut_ptr(), (buf.len() * 2) as c_ulong);
    String::from_utf16_lossy(&buf)
        .trim_end_matches('\0')
        .to_string()
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Backing source for `FPDF_LoadCustomDocument`: streams bytes on demand from disk
/// instead of reading the whole PDF into memory, while supporting arbitrary Unicode paths
/// on every OS (including Windows).
struct FileSource {
    reader: BufReader<File>,
}

unsafe extern "C" fn read_block(
    param: *mut c_void,
    position: c_ulong,
    buf: *mut c_uchar,
    size: c_ulong,
) -> c_int {
    if size == 0 {
        return 1;
    }
    // SAFETY: `param` points to the boxed `FileSource` owned by `RawDoc`, which outlives
    // the `FPDF_DOCUMENT` handle (closed in `RawDoc::drop` before fields drop), and PDFium
    // supplies a valid writable buffer of `size` bytes.
    let source = unsafe { &mut *param.cast::<FileSource>() };
    let dst = unsafe { std::slice::from_raw_parts_mut(buf, size as usize) };
    // PDFium reads mostly small, nearby blocks. `seek` would discard the buffer on every
    // call (a full 64 KiB refill per block); `seek_relative` keeps it when the target is
    // already buffered.
    let Ok(current) = source.reader.stream_position() else {
        return 0;
    };
    #[allow(clippy::unnecessary_cast)]
    let offset = position as i64 - current as i64;
    if source.reader.seek_relative(offset).is_err() {
        return 0;
    }
    match source.reader.read_exact(dst) {
        Ok(()) => 1,
        Err(_) => 0,
    }
}

/// A document opened via a custom file reader (streams on demand from disk, works with
/// arbitrary Unicode file names everywhere).
pub struct RawDoc<'a> {
    b: Bindings<'a>,
    handle: FPDF_DOCUMENT,
    /// Kept alive (at a stable heap address) until `FPDF_CloseDocument` runs in `Drop`.
    _source: Box<FileSource>,
}

impl<'a> RawDoc<'a> {
    pub fn open(pdfium: &'a Pdfium, path: &Path) -> AppResult<Self> {
        let b = pdfium.bindings();
        let file = File::open(path)?;
        let len = file.metadata()?.len();
        let file_len = c_ulong::try_from(len)
            .map_err(|_| AppError::InvalidPdf("The PDF is too large to open.".into()))?;
        let mut source = Box::new(FileSource {
            reader: BufReader::with_capacity(64 * 1024, file),
        });
        let mut access = FPDF_FILEACCESS {
            m_FileLen: file_len,
            m_GetBlock: Some(read_block),
            m_Param: (&mut *source as *mut FileSource).cast::<c_void>(),
        };
        // SAFETY: `source` is heap-allocated and owned by the returned `RawDoc`, so its
        // address stays valid until `FPDF_CloseDocument` completes in `Drop`; `access`
        // itself only needs to outlive the `FPDF_LoadCustomDocument` call.
        let handle = unsafe { b.FPDF_LoadCustomDocument(&mut access, None) };
        if handle.is_null() {
            // SAFETY: plain query of the thread's last error.
            let err = unsafe { b.FPDF_GetLastError() };
            return Err(if err == ERR_PASSWORD {
                AppError::PasswordProtected("This PDF is password-protected.".into())
            } else {
                AppError::InvalidPdf("The file is damaged or isn't a valid PDF.".into())
            });
        }
        Ok(Self {
            b,
            handle,
            _source: source,
        })
    }

    pub fn page_count(&self) -> u32 {
        // SAFETY: valid document handle.
        unsafe { self.b.FPDF_GetPageCount(self.handle) }.max(0) as u32
    }

    /// True if the document has an interactive (AcroForm) form.
    pub fn has_form(&self) -> bool {
        // SAFETY: valid document handle. 0 = no form.
        unsafe { self.b.FPDF_GetFormType(self.handle) != 0 }
    }

    pub fn page(&self, index: u32) -> AppResult<RawPage<'_>> {
        // SAFETY: valid document handle; a null result is checked.
        let handle = unsafe { self.b.FPDF_LoadPage(self.handle, index as c_int) };
        if handle.is_null() {
            return Err(AppError::Pdf(format!("couldn't load page {}", index + 1)));
        }
        Ok(RawPage { b: self.b, handle })
    }

    pub fn delete_page(&self, index: u32) {
        // SAFETY: valid document handle; PDFium ignores out-of-range indices.
        unsafe { self.b.FPDFPage_Delete(self.handle, index as c_int) }
    }

    /// Moves the pages at `indices` (in that order) to start at `dest`.
    pub fn move_pages(&self, indices: &[i32], dest: u32) -> AppResult<()> {
        // SAFETY: the slice outlives the call; PDFium validates the indices.
        let ok = unsafe {
            self.b.FPDF_MovePages(
                self.handle,
                indices.as_ptr(),
                indices.len() as c_ulong,
                dest as c_int,
            )
        };
        if self.b.is_true(ok) {
            Ok(())
        } else {
            Err(AppError::Pdf("couldn't reorder the pages".into()))
        }
    }

    /// Copies pages `indices` of `src` into this document, starting at `at`.
    pub fn import_pages(&self, src: &RawDoc<'_>, indices: &[i32], at: u32) -> AppResult<()> {
        // SAFETY: both handles are valid documents; the slice outlives the call.
        let ok = unsafe {
            self.b.FPDF_ImportPagesByIndex(
                self.handle,
                src.handle,
                indices.as_ptr(),
                indices.len() as c_ulong,
                at as c_int,
            )
        };
        if self.b.is_true(ok) {
            Ok(())
        } else {
            Err(AppError::Pdf("couldn't copy the pages".into()))
        }
    }

    /// Writes the document to `dest` (a full rewrite, not an incremental update).
    pub fn save(&self, dest: &Path) -> AppResult<()> {
        #[repr(C)]
        struct Sink {
            // Must be first: PDFium passes a pointer to it back to `write_block`.
            base: FPDF_FILEWRITE,
            out: BufWriter<File>,
            failed: bool,
        }
        unsafe extern "C" fn write_block(
            this: *mut FPDF_FILEWRITE,
            data: *const c_void,
            size: c_ulong,
        ) -> c_int {
            // SAFETY: `this` is the `base` field of the `Sink` below (repr(C), first field),
            // and PDFium passes a valid buffer of `size` bytes.
            let sink = unsafe { &mut *this.cast::<Sink>() };
            let block = unsafe { std::slice::from_raw_parts(data.cast::<u8>(), size as usize) };
            match sink.out.write_all(block) {
                Ok(()) => 1,
                Err(_) => {
                    sink.failed = true;
                    0
                }
            }
        }
        let mut sink = Sink {
            base: FPDF_FILEWRITE {
                version: 1,
                WriteBlock: Some(write_block),
            },
            out: BufWriter::with_capacity(256 * 1024, File::create(dest)?),
            failed: false,
        };
        // SAFETY: `sink` lives until the call returns; PDFium only uses it during the call.
        let ok = unsafe {
            self.b
                .FPDF_SaveAsCopy(self.handle, &mut sink.base, NO_INCREMENTAL)
        };
        sink.out.flush()?;
        if !self.b.is_true(ok) || sink.failed {
            return Err(AppError::Pdf("couldn't save the PDF".into()));
        }
        Ok(())
    }
}

impl Drop for RawDoc<'_> {
    fn drop(&mut self) {
        // SAFETY: the handle is valid and closed exactly once; pages/forms borrowing this
        // document have already been dropped.
        unsafe { self.b.FPDF_CloseDocument(self.handle) }
    }
}

pub struct RawPage<'d> {
    b: Bindings<'d>,
    handle: FPDF_PAGE,
}

impl RawPage<'_> {
    pub fn rotation(&self) -> i32 {
        // SAFETY: valid page handle. Returns 0..=3 quarter turns.
        unsafe { self.b.FPDFPage_GetRotation(self.handle) * 90 }
    }

    /// Sets the page's /Rotate (degrees, any multiple of 90).
    pub fn set_rotation(&self, degrees: i32) {
        // SAFETY: valid page handle; the value is normalized to 0..=3.
        unsafe {
            self.b
                .FPDFPage_SetRotation(self.handle, degrees.rem_euclid(360) / 90)
        }
    }

    /// Bakes annotation and form appearances into the page content (as printed).
    pub fn flatten(&self) {
        // SAFETY: valid page handle.
        unsafe {
            self.b.FPDFPage_Flatten(self.handle, FLAT_PRINT);
        }
    }

    pub fn annot_count(&self) -> u32 {
        // SAFETY: valid page handle.
        unsafe { self.b.FPDFPage_GetAnnotCount(self.handle) }.max(0) as u32
    }

    pub fn annot(&self, index: u32) -> Option<RawAnnot<'_>> {
        // SAFETY: valid page handle; a null result is checked.
        let handle = unsafe { self.b.FPDFPage_GetAnnot(self.handle, index as c_int) };
        (!handle.is_null()).then_some(RawAnnot { b: self.b, handle })
    }
}

impl Drop for RawPage<'_> {
    fn drop(&mut self) {
        // SAFETY: closed exactly once; annotations borrowing this page are already dropped.
        unsafe { self.b.FPDF_ClosePage(self.handle) }
    }
}

pub struct RawAnnot<'p> {
    b: Bindings<'p>,
    handle: FPDF_ANNOTATION,
}

impl RawAnnot<'_> {
    pub fn subtype(&self) -> i32 {
        // SAFETY: valid annotation handle.
        unsafe { self.b.FPDFAnnot_GetSubtype(self.handle) }
    }
}

impl Drop for RawAnnot<'_> {
    fn drop(&mut self) {
        // SAFETY: closed exactly once.
        unsafe { self.b.FPDFPage_CloseAnnot(self.handle) }
    }
}

/// PDFium's form-fill environment for a document: lets us operate fields like a viewer.
pub struct RawForm<'d> {
    b: Bindings<'d>,
    handle: FPDF_FORMHANDLE,
    /// PDFium keeps a pointer to this for the environment's whole life.
    _info: Box<FPDF_FORMFILLINFO>,
}

impl<'d> RawForm<'d> {
    pub fn new(doc: &'d RawDoc<'_>) -> AppResult<Self> {
        // SAFETY: an all-zero FPDF_FORMFILLINFO is valid (all callbacks absent, which PDFium
        // checks before calling); version 1 = only stable interfaces.
        let mut info: Box<FPDF_FORMFILLINFO> = Box::new(unsafe { std::mem::zeroed() });
        info.version = 1;
        // SAFETY: valid document; `info` is boxed and kept alive in the returned struct.
        let handle = unsafe {
            doc.b
                .FPDFDOC_InitFormFillEnvironment(doc.handle, &mut *info)
        };
        if handle.is_null() {
            return Err(AppError::Pdf("couldn't open the PDF's form".into()));
        }
        Ok(Self {
            b: doc.b,
            handle,
            _info: info,
        })
    }

    /// Must be called after loading a page, before using its fields.
    pub fn attach(&self, page: &RawPage<'_>) {
        // SAFETY: valid page and form handles.
        unsafe { self.b.FORM_OnAfterLoadPage(page.handle, self.handle) }
    }

    /// Must be called before the page is closed.
    pub fn detach(&self, page: &RawPage<'_>) {
        // SAFETY: valid page and form handles.
        unsafe { self.b.FORM_OnBeforeClosePage(page.handle, self.handle) }
    }

    pub fn field_name(&self, annot: &RawAnnot<'_>) -> String {
        // SAFETY: valid handles; the buffer pointer/length come from `read_wide`.
        read_wide(|buf, len| unsafe {
            self.b
                .FPDFAnnot_GetFormFieldName(self.handle, annot.handle, buf, len)
        })
    }

    pub fn field_type(&self, annot: &RawAnnot<'_>) -> c_int {
        // SAFETY: valid handles.
        unsafe { self.b.FPDFAnnot_GetFormFieldType(self.handle, annot.handle) }
    }

    /// A checkbox/radio button's "on" value.
    pub fn export_value(&self, annot: &RawAnnot<'_>) -> String {
        // SAFETY: valid handles; the buffer pointer/length come from `read_wide`.
        read_wide(|buf, len| unsafe {
            self.b
                .FPDFAnnot_GetFormFieldExportValue(self.handle, annot.handle, buf, len)
        })
    }

    pub fn is_checked(&self, annot: &RawAnnot<'_>) -> bool {
        // SAFETY: valid handles.
        self.b
            .is_true(unsafe { self.b.FPDFAnnot_IsChecked(self.handle, annot.handle) })
    }

    pub fn option_count(&self, annot: &RawAnnot<'_>) -> u32 {
        // SAFETY: valid handles.
        unsafe { self.b.FPDFAnnot_GetOptionCount(self.handle, annot.handle) }.max(0) as u32
    }

    pub fn focus(&self, annot: &RawAnnot<'_>) -> bool {
        // SAFETY: valid handles.
        self.b
            .is_true(unsafe { self.b.FORM_SetFocusedAnnot(self.handle, annot.handle) })
    }

    /// Commits the focused field's value (like clicking elsewhere).
    pub fn blur(&self) {
        // SAFETY: valid form handle.
        unsafe {
            self.b.FORM_ForceToKillFocus(self.handle);
        }
    }

    /// Replaces the focused text field's whole content.
    pub fn replace_text(&self, page: &RawPage<'_>, text: &str) {
        let text = wide(text);
        // SAFETY: valid handles; `text` is NUL-terminated UTF-16 and outlives the calls.
        unsafe {
            self.b.FORM_SelectAllText(self.handle, page.handle);
            self.b
                .FORM_ReplaceSelection(self.handle, page.handle, text.as_ptr());
        }
    }

    /// Selects or deselects option `index` of the focused choice field.
    pub fn set_option(&self, page: &RawPage<'_>, index: u32, selected: bool) -> bool {
        // SAFETY: valid handles; PDFium validates the index.
        self.b.is_true(unsafe {
            self.b.FORM_SetIndexSelected(
                self.handle,
                page.handle,
                index as c_int,
                self.b.bool_to_pdfium(selected),
            )
        })
    }

    /// Presses Space on a checkbox or radio button, like a keyboard user: toggles the
    /// checkbox / selects the radio button and commits it to the field (a mouse click only
    /// changes the on-screen widget until focus moves).
    pub fn press(&self, page: &RawPage<'_>, annot: &RawAnnot<'_>) -> bool {
        if !self.focus(annot) {
            return false;
        }
        // SAFETY: valid handles; 0x20 is the Space character.
        let handled = unsafe { self.b.FORM_OnChar(self.handle, page.handle, 0x20, 0) };
        self.blur();
        self.b.is_true(handled)
    }
}

impl Drop for RawForm<'_> {
    fn drop(&mut self) {
        // SAFETY: valid form handle, exited exactly once before the document is closed
        // (enforced by the borrow of the document).
        unsafe { self.b.FPDFDOC_ExitFormFillEnvironment(self.handle) }
    }
}
