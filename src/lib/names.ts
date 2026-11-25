/**
 * Display-name rules, mirroring `src-tauri/src/storage/naming.rs` for instant inline
 * validation. The backend remains the authority (it re-validates on rename).
 */

import type { DocumentFormat } from "./api";
import { LIBRARY_EXTENSIONS } from "./document-format";
import { t } from "./i18n";

export const INVALID_CHARS = ["<", ">", ":", '"', "/", "\\", "|", "?", "*"] as const;
export const MAX_NAME_BYTES = 200;

const RESERVED = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ...Array.from({ length: 10 }, (_, i) => `COM${i}`),
  ...Array.from({ length: 10 }, (_, i) => `LPT${i}`),
]);

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

export type NameCheck = { ok: true; name: string } | { ok: false; error: string };

/** Strips a trailing `.pdf`/`.docx`/… (any case) that users often type out of habit. */
function stripKnownExt(name: string): string {
  const lower = name.toLowerCase();
  const ext = LIBRARY_EXTENSIONS.find((e) => lower.endsWith(`.${e}`));
  return ext ? name.slice(0, -(ext.length + 1)) : name;
}

export function validateDisplayName(input: string): NameCheck {
  const name = stripKnownExt(input.trim()).trim().normalize("NFC");
  if (!name) return { ok: false, error: t("names.empty") };
  if (name === "." || name === "..") return { ok: false, error: t("names.notAllowed") };
  const bad = INVALID_CHARS.filter((c) => name.includes(c));
  if (bad.length) return { ok: false, error: t("names.invalidChars", { chars: bad.join(" ") }) };
  if (CONTROL.test(name)) return { ok: false, error: t("names.controlChars") };
  if (name.endsWith(".")) return { ok: false, error: t("names.endsWithPeriod") };
  const stem = (name.split(".")[0] ?? "").trimEnd();
  if (RESERVED.has(stem.toUpperCase())) return { ok: false, error: t("names.reserved", { name: stem }) };
  if (new TextEncoder().encode(name).length > MAX_NAME_BYTES) return { ok: false, error: t("names.tooLong") };
  return { ok: true, name };
}

/**
 * Case-insensitive uniqueness key (matches `documents.name_key`). It includes the extension,
 * so a PDF and a Word file may share a display name.
 */
export function nameKey(displayName: string, format: DocumentFormat = "pdf"): string {
  return `${displayName}.${format}`.normalize("NFC").toLowerCase();
}

/** Message used for name conflicts (same wording as the backend). */
export function conflictMessage(name: string): string {
  return t("names.conflict", { name });
}
