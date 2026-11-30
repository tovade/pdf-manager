/**
 * Checks every palette × mode in index.css for WCAG contrast, so a new or tweaked palette
 * can't ship with unreadable text. Evaluates the token blocks the way the browser would:
 * matching selectors on <html>, cascade by specificity then source order, var() and calc().
 */
import { describe, expect, it } from "vitest";

import cssSource from "@/index.css?raw";

import { PALETTES, type Palette, type ResolvedTheme } from "./prefs";

const css = cssSource.replace(/\/\*[\s\S]*?\*\//g, "");

interface Block {
  selector: string;
  decls: Map<string, string>;
  order: number;
}

/** Innermost `selector { declarations }` blocks. */
const blocks: Block[] = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m, order) => {
  const decls = new Map<string, string>();
  for (const d of (m[2] ?? "").split(";")) {
    const i = d.indexOf(":");
    const name = d.slice(0, i).trim();
    if (i > 0 && name.startsWith("--")) decls.set(name, d.slice(i + 1).trim());
  }
  return { selector: (m[1] ?? "").trim(), decls, order };
});

/** Specificity of the selector forms the token blocks use, or null if it doesn't apply. */
function specificity(selector: string, mode: ResolvedTheme, palette: Palette): number | null {
  if (selector === ":root") return 1;
  if (selector === ".dark") return mode === "dark" ? 1 : null;
  const m = /^\[data-theme="(\w+)"\](:not\(\.dark\)|\.dark)?$/.exec(selector);
  if (m?.[1] !== palette) return null;
  if (m[2] === ".dark") return mode === "dark" ? 2 : null;
  if (m[2] === ":not(.dark)") return mode === "light" ? 2 : null;
  return 1;
}

function tokens(mode: ResolvedTheme, palette: Palette): Map<string, string> {
  const applied = blocks
    .map((b) => ({ b, s: specificity(b.selector, mode, palette) }))
    .filter((x): x is { b: Block; s: number } => x.s !== null)
    .sort((x, y) => x.s - y.s || x.b.order - y.b.order);
  const out = new Map<string, string>();
  for (const { b } of applied) for (const [k, v] of b.decls) out.set(k, v);
  return out;
}

function resolve(vars: Map<string, string>, value: string, depth = 0): string {
  if (depth > 20) throw new Error(`var() cycle in ${value}`);
  const substituted = value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
    const v = vars.get(name);
    if (v === undefined) throw new Error(`undefined ${name}`);
    return resolve(vars, v, depth + 1);
  });
  // Innermost calc() first: left-to-right + - * / on plain numbers.
  let s = substituted;
  for (;;) {
    const next = s.replace(/calc\(([^()]*)\)/, (_, expr: string) => {
      const parts = expr.trim().split(/\s+/);
      let acc = Number(parts[0]);
      for (let i = 1; i < parts.length; i += 2) {
        const n = Number(parts[i + 1]);
        const op = parts[i];
        acc = op === "+" ? acc + n : op === "-" ? acc - n : op === "*" ? acc * n : acc / n;
      }
      if (!Number.isFinite(acc)) throw new Error(`bad calc(${expr})`);
      return String(acc);
    });
    if (next === s) return s;
    s = next;
  }
}

type Rgba = [number, number, number, number];

/** oklch() → gamma-encoded sRGB (clipped to gamut) with alpha. */
function parseOklch(value: string): Rgba {
  const m = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)(%?))?\s*\)$/.exec(value);
  if (!m) throw new Error(`not an oklch() colour: ${value}`);
  const [L, C, H] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const alpha = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s,
  ];
  const gamma = lin.map((c) => {
    const x = Math.min(1, Math.max(0, c));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  });
  return [gamma[0] ?? 0, gamma[1] ?? 0, gamma[2] ?? 0, alpha];
}

const over = (top: Rgba, bottom: Rgba): Rgba => [
  top[0] * top[3] + bottom[0] * (1 - top[3]),
  top[1] * top[3] + bottom[1] * (1 - top[3]),
  top[2] * top[3] + bottom[2] * (1 - top[3]),
  1,
];

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/** [text, surface, minimum]; surfaces may be translucent, composited over --background. */
const TEXT = 4.5;
const UI = 3;
const PAIRS: [string, string, number][] = [
  ["--foreground", "--background", TEXT],
  ["--card-foreground", "--card", TEXT],
  ["--popover-foreground", "--popover", TEXT],
  ["--primary-foreground", "--primary", TEXT],
  ["--secondary-foreground", "--secondary", TEXT],
  ["--muted-foreground", "--background", TEXT],
  ["--muted-foreground", "--muted", TEXT],
  ["--accent-foreground", "--accent", TEXT],
  ["--destructive-foreground", "--destructive", TEXT],
  ["--sidebar-foreground", "--sidebar", TEXT],
  ["--sidebar-accent-foreground", "--sidebar-accent", TEXT],
  ["--sidebar-primary-foreground", "--sidebar-primary", TEXT],
  ["--selection-foreground", "--selection", TEXT],
  // Used for links, icons, focus rings and error text: non-text contrast at least.
  ["--primary", "--background", UI],
  ["--ring", "--background", UI],
  ["--destructive", "--background", UI],
  // Drawn over the PDF page, which is white in every theme.
  ["--hint", "--page", UI],
];

const PAGE: Rgba = [1, 1, 1, 1];

describe.each(PALETTES.flatMap((p) => (["light", "dark"] as const).map((m) => [p, m] as const)))(
  "palette %s (%s)",
  (palette, mode) => {
    const vars = tokens(mode, palette);
    const color = (name: string): Rgba => {
      if (name === "--page") return PAGE;
      const v = vars.get(name);
      if (v === undefined) throw new Error(`missing ${name}`);
      return parseOklch(resolve(vars, v));
    };
    const background = color("--background");

    it.each(PAIRS)("%s on %s", (fg, bg, min) => {
      const surface = over(color(bg), background);
      const ratio = contrast(over(color(fg), surface), surface);
      expect(ratio, `${fg} on ${bg}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(min);
    });
  },
);
