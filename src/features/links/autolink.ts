/**
 * Web and email addresses written as plain page text (no link annotation), which readers
 * like Chrome and Acrobat make clickable too.
 */

export interface FoundAddress {
  /** [start, end) in the searched text. */
  start: number;
  end: number;
  /** What opening it opens: an http(s) URL or a `mailto:` address. */
  url: string;
}

const WEB = /\b(?:https?:\/\/|www\.)[^\s<>"'`{}|\\^]+/gi;
const EMAIL = /(?<![\w.+-])[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
/** Punctuation that ends a sentence rather than the address. */
const TRAILING = /[.,;:!?'"*]+$/;

/** Drops trailing punctuation and a closing bracket that has no opening one in the address. */
function trimEnd(s: string): string {
  let out = s.replace(TRAILING, "");
  for (const [open, close] of [
    ["(", ")"],
    ["[", "]"],
  ] as const) {
    while (out.endsWith(close) && out.split(open).length <= out.split(close).length - 1)
      out = out.slice(0, -1).replace(TRAILING, "");
  }
  return out;
}

export function findAddresses(text: string): FoundAddress[] {
  const found: FoundAddress[] = [];
  for (const m of text.matchAll(WEB)) {
    const raw = trimEnd(m[0]);
    // Need something after the scheme / "www." to be an address.
    if (!/^(?:https?:\/\/|www\.)[^./]+\.?\S*$/i.test(raw) || /^(?:https?:\/\/|www\.)$/i.test(raw)) continue;
    if (/^www\./i.test(raw) && !/^www\.[^.]+\.[^.]/i.test(raw)) continue;
    const url = /^www\./i.test(raw) ? `https://${raw}` : raw;
    found.push({ start: m.index, end: m.index + raw.length, url });
  }
  for (const m of text.matchAll(EMAIL)) {
    const start = m.index;
    const raw = trimEnd(m[0]).replace(/^[.+-]+/, "");
    const lead = m[0].indexOf(raw);
    const s = start + lead;
    // Not part of a web address already found (e.g. https://user@host).
    if (found.some((f) => s < f.end && s + raw.length > f.start)) continue;
    found.push({ start: s, end: s + raw.length, url: `mailto:${raw}` });
  }
  return found.sort((a, b) => a.start - b.start);
}
