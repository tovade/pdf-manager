/**
 * Finding text in a page's text content (what pdf.js extracts: real text, or the invisible
 * words OCR added). Matching ignores case, accents and how whitespace is laid out, so a
 * phrase is found even when it wraps onto the next line.
 */

/** The parts of a pdf.js text item that searching needs. */
export interface TextRun {
  str: string;
  hasEOL?: boolean;
  /** pdf.js text matrix [a, b, c, d, e, f] in PDF user space (e, f = baseline origin). */
  transform?: readonly number[];
  height?: number;
}

/** A page's text as one string, with where each text run starts in it. */
export interface PageText {
  text: string;
  /** Offset of run i in `text` (runs are joined with a space where a line ends). */
  starts: number[];
  runs: readonly TextRun[];
}

export function buildPageText(runs: readonly TextRun[]): PageText {
  let text = "";
  const starts: number[] = [];
  for (const run of runs) {
    starts.push(text.length);
    text += run.str;
    if (run.hasEOL) text += " ";
  }
  return { text, starts, runs };
}

export function hasText(page: PageText): boolean {
  return page.text.trim().length > 0;
}

/** Lower case without accents, one char at a time, with a map back to original offsets. */
function fold(text: string): { folded: string; origin: number[] } {
  let folded = "";
  const origin: number[] = [];
  let i = 0;
  for (const ch of text) {
    // A lone combining accent folds to nothing.
    const f = ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    origin.push(...new Array<number>(f.length).fill(i));
    folded += f;
    i += ch.length;
  }
  origin.push(i);
  return { folded, origin };
}

/** A regex for the query (null for a blank one): folded, any whitespace run matches any other. */
export function queryPattern(query: string): RegExp | null {
  const words = fold(query.trim()).folded.split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(escaped.join("\\s+"), "gu");
}

/** One occurrence: [start, end) in `PageText.text`. */
export interface TextMatch {
  start: number;
  end: number;
}

export function findInPage(page: PageText, pattern: RegExp): TextMatch[] {
  const { folded, origin } = fold(page.text);
  const out: TextMatch[] = [];
  pattern.lastIndex = 0;
  for (const m of folded.matchAll(pattern)) {
    if (!m[0]) continue;
    const start = origin[m.index] ?? 0;
    let end = origin[m.index + m[0].length] ?? page.text.length;
    // Keep accents that follow the last letter (decomposed text).
    while (end < page.text.length && /\p{M}/u.test(page.text[end] ?? "")) end++;
    if (end > start) out.push({ start, end });
  }
  return out;
}

/** The part of one run a match covers: characters [from, to) of `runs[run].str`. */
export interface RunRange {
  run: number;
  from: number;
  to: number;
}

/** Splits a match into the runs it spans (skipping the joining spaces). */
export function matchRanges(page: PageText, match: TextMatch): RunRange[] {
  const out: RunRange[] = [];
  page.runs.forEach((run, i) => {
    const start = page.starts[i] ?? 0;
    const end = start + run.str.length;
    const from = Math.max(match.start, start);
    const to = Math.min(match.end, end);
    if (to > from) out.push({ run: i, from: from - start, to: to - start });
  });
  return out;
}

/**
 * The top of a match in user space (for scrolling to it): the highest top edge of the runs
 * it covers, or null if pdf.js didn't give positions.
 */
export function matchTop(page: PageText, ranges: readonly RunRange[]): { left: number; top: number } | null {
  let best: { left: number; top: number } | null = null;
  for (const { run } of ranges) {
    const r = page.runs[run];
    const tr = r?.transform;
    if (!r || !tr || tr.length < 6) continue;
    const left = tr[4] ?? 0;
    const top = (tr[5] ?? 0) + (r.height ?? 0);
    if (!best || top > best.top) best = { left, top };
  }
  return best;
}
