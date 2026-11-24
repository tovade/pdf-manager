/**
 * Display-name rules, mirroring `src-tauri/src/storage/naming.rs` for instant inline
 * validation. The backend remains the authority (it re-validates on rename).
 */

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

function stripPdfExt(name: string): string {
  return name.toLowerCase().endsWith(".pdf") ? name.slice(0, -4) : name;
}

export function validateDisplayName(input: string): NameCheck {
  const name = stripPdfExt(input.trim()).trim().normalize("NFC");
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

/** Case-insensitive uniqueness key (matches `documents.name_key`). */
export function nameKey(displayName: string): string {
  return `${displayName}.pdf`.normalize("NFC").toLowerCase();
}

/** Message used for name conflicts (same wording as the backend). */
export function conflictMessage(name: string): string {
  return t("names.conflict", { name });
}
