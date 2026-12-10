/**
 * Text box layout shared by the on-screen overlay and the PDF export (the exporter in
 * `src-tauri/src/pdf/export.rs` uses the same constants and the stored `lines`).
 *
 * All values are in points, in display orientation (the box reads upright on screen).
 */

import type { PayloadOf } from "./shapes";

export const TEXT_FONT_FAMILY = "PDFShelf Annot";
export const TEXT_PADDING = 4;
export const LINE_HEIGHT = 1.3;
/** Distance from the top of a line box to its baseline, as a fraction of the font size. */
export const BASELINE = 1.0;
export const MIN_TEXT_WIDTH = 24;

export type Measure = (text: string) => number;

/** Greedy word wrap honoring explicit newlines; words longer than a line are broken. */
export function wrapText(text: string, maxWidth: number, measure: Measure): string[] {
  const width = Math.max(1, maxWidth);
  const out: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const token of paragraph.split(/(\s+)/)) {
      if (!token) continue;
      if (/^\s+$/.test(token)) {
        // Whitespace is kept between words (and dropped at line starts / wrap points).
        if (line) line += token;
        continue;
      }
      if (measure(line + token) <= width) {
        line += token;
        continue;
      }
      if (line.trim()) out.push(line.trimEnd());
      // Start the word on a fresh line, breaking it by characters if it's still too wide.
      let word = token;
      while (word.length > 1 && measure(word) > width) {
        let cut = 1;
        while (cut < word.length && measure(word.slice(0, cut + 1)) <= width) cut++;
        out.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      line = word;
    }
    out.push(line.trimEnd());
  }
  return out;
}

export function textBoxHeight(lineCount: number, fontSize: number): number {
  return TEXT_PADDING * 2 + Math.max(1, lineCount) * fontSize * LINE_HEIGHT;
}

/** Baseline offset of line `i` from the top of the box. */
export function baselineOffset(i: number, fontSize: number): number {
  return TEXT_PADDING + fontSize * BASELINE + i * fontSize * LINE_HEIGHT;
}

let canvasCtx: CanvasRenderingContext2D | null = null;
let lastCanvasFont = "";
let fontLoaded = false;
let fontPromise: Promise<unknown> | null = null;

/** Measures with the bundled annotation font (call `ensureTextFont()` first). */
export function canvasMeasure(fontSize: number): Measure {
  canvasCtx ??= document.createElement("canvas").getContext("2d");
  const ctx = canvasCtx;
  if (!ctx) return (s) => s.length * fontSize * 0.55;
  const font = `${fontSize}px "${TEXT_FONT_FAMILY}"`;
  return (s) => {
    if (lastCanvasFont !== font) {
      ctx.font = font;
      lastCanvasFont = font;
    }
    return ctx.measureText(s).width;
  };
}

export function isTextFontReady(): boolean {
  return fontLoaded;
}

export function ensureTextFont(): Promise<unknown> {
  if (fontLoaded) return Promise.resolve();
  fontPromise ??= document.fonts.load(`16px "${TEXT_FONT_FAMILY}"`).then(
    (res) => {
      fontLoaded = true;
      return res;
    },
    (err: unknown) => {
      fontPromise = null;
      throw err;
    },
  );
  return fontPromise;
}

/** Lays out text for a box `width` points wide; returns the wrapped lines and box height. */
export function layoutTextBox(text: string, width: number, fontSize: number, measure: Measure) {
  const lines = wrapText(text, width - TEXT_PADDING * 2, measure);
  return { lines, height: textBoxHeight(lines.length, fontSize) };
}

/** Recomputes a text box's wrapped `lines` and `height` (e.g. after its text, width or size changed). */
export function relayoutText(p: PayloadOf<"text">): PayloadOf<"text"> {
  const { lines, height } = layoutTextBox(p.text, p.width, p.fontSize, canvasMeasure(p.fontSize));
  return { ...p, lines, height };
}
