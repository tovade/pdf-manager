//! Display-name rules. A document's file on disk is always `<display name>.<extension>`, so a display
//! name must be a valid file name on Windows, macOS and Linux. `src/lib/names.ts` mirrors
//! these rules for instant inline validation; this module stays the authority.

use unicode_normalization::UnicodeNormalization;

use super::format::DocumentFormat;
use crate::error::{AppError, AppResult};

/// Characters that are invalid in file names on at least one supported OS.
pub const INVALID_CHARS: &[char] = &['<', '>', ':', '"', '/', '\\', '|', '?', '*'];

/// Max UTF-8 bytes of the display name (leaves room for ".pptx" and " (999)" under the
/// common 255-byte file-name limit).
pub const MAX_NAME_BYTES: usize = 200;

const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM0", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7",
    "COM8", "COM9", "LPT0", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Strips a trailing supported extension (`.pdf`, `.docx`, …, any case) that users often
/// type out of habit.
fn strip_known_ext(name: &str) -> &str {
    for format in DocumentFormat::ALL {
        let ext = format.extension();
        let cut = name.len().saturating_sub(ext.len() + 1);
        if name.len() > ext.len()
            && name.is_char_boundary(cut)
            && name[cut..].starts_with('.')
            && name[cut + 1..].eq_ignore_ascii_case(ext)
        {
            return &name[..cut];
        }
    }
    name
}

/// Validates a user-entered display name and returns its normalized form (trimmed, NFC,
/// without a `.pdf`/`.docx`/… suffix). Never silently changes characters: invalid input is an error
/// with a human-readable message.
pub fn validate_display_name(input: &str) -> AppResult<String> {
    let name: String = strip_known_ext(input.trim()).trim().nfc().collect();
    if name.is_empty() {
        return Err(AppError::InvalidName("Name can't be empty".into()));
    }
    if name == "." || name == ".." {
        return Err(AppError::InvalidName("That name isn't allowed".into()));
    }
    let bad: Vec<char> = name
        .chars()
        .filter(|c| INVALID_CHARS.contains(c) || c.is_control())
        .collect();
    if !bad.is_empty() {
        let shown: String = bad
            .iter()
            .filter(|c| !c.is_control())
            .map(|c| format!("{c} "))
            .collect();
        let msg = if shown.is_empty() {
            "Name can't contain control characters".to_string()
        } else {
            format!("Name can't contain {}", shown.trim_end())
        };
        return Err(AppError::InvalidName(msg));
    }
    if name.ends_with('.') {
        return Err(AppError::InvalidName("Name can't end with a period".into()));
    }
    let stem = name.split('.').next().unwrap_or("").trim_end();
    if RESERVED.iter().any(|r| r.eq_ignore_ascii_case(stem)) {
        return Err(AppError::InvalidName(format!(
            "\"{stem}\" is a reserved name on Windows"
        )));
    }
    if name.len() > MAX_NAME_BYTES {
        return Err(AppError::InvalidName("Name is too long".into()));
    }
    Ok(name)
}

/// Turns an arbitrary file stem (e.g. from an imported file) into a valid display name by
/// replacing invalid characters, rather than rejecting it.
pub fn sanitize_display_name(input: &str) -> String {
    let replaced: String = strip_known_ext(input.trim())
        .nfc()
        .map(|c| {
            if INVALID_CHARS.contains(&c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let mut name = replaced.trim().trim_end_matches('.').trim_end().to_string();
    if name.len() > MAX_NAME_BYTES {
        let mut cut = MAX_NAME_BYTES;
        while !name.is_char_boundary(cut) {
            cut -= 1;
        }
        name.truncate(cut);
        name = name.trim_end().trim_end_matches('.').to_string();
    }
    let stem = name.split('.').next().unwrap_or("").to_string();
    if RESERVED
        .iter()
        .any(|r| r.eq_ignore_ascii_case(stem.trim_end()))
    {
        name = format!("{name}_");
    }
    if name.is_empty() || name == "." || name == ".." {
        name = "Untitled".into();
    }
    name
}

pub fn file_name_for(display_name: &str, format: DocumentFormat) -> String {
    format!("{display_name}.{}", format.extension())
}

/// Case-insensitive key used for uniqueness (`documents.name_key`). It includes the
/// extension, so "Report.pdf" and "Report.docx" can sit side by side.
pub fn name_key(display_name: &str, format: DocumentFormat) -> String {
    file_name_for(display_name, format)
        .nfc()
        .collect::<String>()
        .to_lowercase()
}

/// Returns `base`, or `base (2)`, `base (3)`, … — the first candidate `is_taken` rejects.
pub fn unique_name(
    base: &str,
    mut is_taken: impl FnMut(&str) -> AppResult<bool>,
) -> AppResult<String> {
    if !is_taken(base)? {
        return Ok(base.to_string());
    }
    for n in 2..10_000 {
        let candidate = format!("{base} ({n})");
        if !is_taken(&candidate)? {
            return Ok(candidate);
        }
    }
    Err(AppError::NameConflict(format!(
        "Couldn't find a free name for \"{base}\""
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_accepts_and_normalizes() {
        assert_eq!(
            validate_display_name("  Report 2024  ").unwrap(),
            "Report 2024"
        );
        assert_eq!(validate_display_name("Invoice.PDF").unwrap(), "Invoice");
        assert_eq!(validate_display_name("Deck.pptx").unwrap(), "Deck");
        assert_eq!(validate_display_name("v1.docx.bak").unwrap(), "v1.docx.bak");
        assert_eq!(validate_display_name("v1.2 notes").unwrap(), "v1.2 notes");
        // NFD "é" (e + combining acute) becomes NFC.
        assert_eq!(
            validate_display_name("Caf\u{0065}\u{0301}").unwrap(),
            "Caf\u{00e9}"
        );
        assert_eq!(
            validate_display_name("日本語のファイル").unwrap(),
            "日本語のファイル"
        );
    }

    #[test]
    fn validate_rejects_invalid() {
        for bad in [
            "",
            "   ",
            ".pdf",
            ".",
            "..",
            "a/b",
            "a\\b",
            "what?",
            "x:y",
            "a*",
            "pipe|",
            "quote\"",
            "<tag>",
            "trailing.",
            "CON",
            "nul",
            "com1.backup",
            "LPT9",
            "tab\tname",
        ] {
            assert!(
                matches!(validate_display_name(bad), Err(AppError::InvalidName(_))),
                "expected {bad:?} to be rejected"
            );
        }
        let long = "a".repeat(MAX_NAME_BYTES + 1);
        assert!(validate_display_name(&long).is_err());
        assert!(validate_display_name(&"a".repeat(MAX_NAME_BYTES)).is_ok());
        // "CONTRACT" merely starts with a reserved word: fine.
        assert!(validate_display_name("CONTRACT").is_ok());
    }

    #[test]
    fn error_message_lists_offending_chars() {
        let Err(AppError::InvalidName(msg)) = validate_display_name("a?b*c") else {
            panic!("expected InvalidName")
        };
        assert!(msg.contains('?') && msg.contains('*'), "{msg}");
    }

    #[test]
    fn sanitize_produces_valid_names() {
        let cases = [
            ("a:b?c", "a_b_c"),
            ("report.pdf", "report"),
            ("  spaced  ", "spaced"),
            ("dots...", "dots"),
            ("CON", "CON_"),
            ("", "Untitled"),
            ("...", "Untitled"),
        ];
        for (input, expected) in cases {
            let out = sanitize_display_name(input);
            assert_eq!(out, expected, "sanitize({input:?})");
            assert!(
                validate_display_name(&out).is_ok(),
                "{out:?} should validate"
            );
        }
        let long = "é".repeat(300);
        let out = sanitize_display_name(&long);
        assert!(out.len() <= MAX_NAME_BYTES);
        assert!(validate_display_name(&out).is_ok());
    }

    #[test]
    fn name_key_is_case_insensitive() {
        let pdf = DocumentFormat::Pdf;
        assert_eq!(name_key("Report", pdf), name_key("REPORT", pdf));
        assert_eq!(name_key("Ünïcode", pdf), name_key("üNÏCODE", pdf));
        assert_eq!(name_key("x", pdf), "x.pdf");
        assert_eq!(name_key("X", DocumentFormat::Docx), "x.docx");
    }

    #[test]
    fn unique_name_appends_counter() {
        let taken = ["report", "report (2)"];
        let got = unique_name("report", |c| Ok(taken.contains(&c))).unwrap();
        assert_eq!(got, "report (3)");
        assert_eq!(unique_name("fresh", |_| Ok(false)).unwrap(), "fresh");
    }
}
