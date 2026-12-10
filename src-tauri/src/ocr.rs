//! Text recognition with the `ocrs` engine (pure Rust, runs fully on this machine).
//!
//! Recognition runs on the calling (blocking) thread, not on the PDFium worker, so
//! thumbnails keep rendering while a document is being recognized. Models load lazily on
//! first use and can be unloaded after a job completes so unpacked ONNX weights don't stay
//! resident in idle memory.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use ocrs::{ImageSource, OcrEngine, OcrEngineParams, TextItem};
use rten::Model;

use crate::error::{AppError, AppResult};

const DETECTION: &str = "text-detection.onnx";
const RECOGNITION: &str = "text-recognition.onnx";

/// A recognized word and its box in image pixels: `[left, top, right, bottom]`.
#[derive(Debug, Clone, PartialEq)]
pub struct OcrWord {
    pub text: String,
    pub rect: [i32; 4],
}

/// Locates the models: `PDFSHELF_OCR_MODELS` (dir) wins, then the app's resource dir
/// (`<resources>/ocr/`), then the source tree (dev/tests).
pub fn models_dir(resource_dir: Option<PathBuf>) -> PathBuf {
    if let Some(dir) = std::env::var_os("PDFSHELF_OCR_MODELS") {
        return PathBuf::from(dir);
    }
    if let Some(dir) = resource_dir.map(|d| d.join("ocr"))
        && dir.join(DETECTION).is_file()
    {
        return dir;
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/ocr")
}

pub struct Ocr {
    models_dir: PathBuf,
    engine: Mutex<Option<Arc<OcrEngine>>>,
}

fn unavailable(message: String) -> AppError {
    AppError::OcrUnavailable(message)
}

fn load(dir: &Path) -> Result<OcrEngine, String> {
    let model = |name: &str| {
        let path = dir.join(name);
        if !path.is_file() {
            return Err(format!(
                "The text recognition models are missing ({}). Run `bun run fetch-ocr-models`.",
                path.display()
            ));
        }
        Model::load_file(&path).map_err(|e| format!("Couldn't load {name}: {e}"))
    };
    OcrEngine::new(OcrEngineParams {
        detection_model: Some(model(DETECTION)?),
        recognition_model: Some(model(RECOGNITION)?),
        ..Default::default()
    })
    .map_err(|e| format!("Couldn't start text recognition: {e}"))
}

impl Ocr {
    pub fn new(models_dir: PathBuf) -> Self {
        Self {
            models_dir,
            engine: Mutex::new(None),
        }
    }

    fn engine(&self) -> AppResult<Arc<OcrEngine>> {
        let mut slot = self.engine.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(engine) = slot.as_ref() {
            return Ok(Arc::clone(engine));
        }
        let engine = Arc::new(load(&self.models_dir).map_err(unavailable)?);
        *slot = Some(Arc::clone(&engine));
        Ok(engine)
    }

    /// Loads the models now (so a missing install is reported before any work starts).
    pub fn ensure_ready(&self) -> AppResult<()> {
        self.engine().map(|_| ())
    }

    /// Drops the loaded ONNX models so their memory is returned to the OS when idle.
    pub fn unload(&self) {
        *self.engine.lock().unwrap_or_else(|p| p.into_inner()) = None;
    }

    /// Recognizes the words in an RGB image (`width * height * 3` bytes).
    pub fn recognize(&self, rgb: &[u8], width: u32, height: u32) -> AppResult<Vec<OcrWord>> {
        let engine = self.engine()?;
        let err =
            |e: &dyn std::fmt::Display| AppError::Internal(format!("text recognition failed: {e}"));
        let source = ImageSource::from_bytes(rgb, (width, height)).map_err(|e| err(&e))?;
        let input = engine.prepare_input(source).map_err(|e| err(&e))?;
        let words = engine.detect_words(&input).map_err(|e| err(&e))?;
        let lines = engine.find_text_lines(&input, &words);
        let texts = engine.recognize_text(&input, &lines).map_err(|e| err(&e))?;
        let mut out = Vec::new();
        for line in texts.iter().flatten() {
            for word in line.words() {
                let text = word.to_string();
                if text.trim().is_empty() {
                    continue;
                }
                let r = word.bounding_rect();
                out.push(OcrWord {
                    text,
                    rect: [r.left(), r.top(), r.right(), r.bottom()],
                });
            }
        }
        Ok(out)
    }
}
