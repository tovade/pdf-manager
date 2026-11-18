/**
 * Acrobat's built-in form scripts, *parsed* (never executed): number/percent/date/time/
 * special formats, their keystroke filters, and simple calculations. Forms made with
 * Acrobat call these functions almost exclusively; any other script is reported as
 * unsupported and ignored.
 */

export interface NumberFormat {
  kind: "number";
  decimals: number;
  /** 0 "1,234.56" · 1 "1234.56" · 2 "1.234,56" · 3 "1234,56" · 4 "1'234.56" */
  sepStyle: number;
  /** 0 "-1,234.56" · 1 red · 2 "(1,234.56)" · 3 red parentheses */
  negStyle: number;
  currency: string;
  prepend: boolean;
}
export type Format =
  | NumberFormat
  | { kind: "percent"; decimals: number; sepStyle: number }
  | { kind: "date"; pattern: string }
  | { kind: "special"; style: number };
export type Keystroke = "number" | "special";
export interface Calculation {
  op: "SUM" | "AVG" | "PRD" | "MIN" | "MAX";
  fields: string[];
}
export interface FieldScripts {
  format: Format | null;
  keystroke: Keystroke | null;
  calculate: Calculation | null;
  /** The field has scripts this app doesn't run (custom JavaScript). */
  unsupported: boolean;
}

const DATE_FORMATS = [
  "m/d",
  "m/d/yy",
  "mm/dd/yy",
  "mm/yy",
  "d-mmm",
  "d-mmm-yy",
  "dd-mmm-yy",
  "yy-mm-dd",
  "mmm-yy",
  "mmmm-yy",
  "mmm d, yyyy",
  "mmmm d, yyyy",
  "m/d/yy h:MM tt",
  "m/d/yy HH:MM",
];
const TIME_FORMATS = ["HH:MM", "h:MM tt", "HH:MM:ss", "h:MM:ss tt"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Splits a JS argument list on top-level commas, keeping quoted strings intact. */
function splitArgs(src: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src.charAt(i);
    if (quote) {
      current += c;
      if (c === "\\" && i + 1 < src.length) current += src.charAt(++i);
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === "(" || c === "[") {
      depth++;
      current += c;
    } else if (c === ")" || c === "]") {
      depth--;
      current += c;
    } else if (c === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else current += c;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

function unquote(s: string | undefined): string | null {
  const m = s ? /^(["'])([\s\S]*)\1$/.exec(s.trim()) : null;
  return m ? (m[2] ?? "").replace(/\\(.)/g, "$1") : null;
}

const int = (s: string | undefined, fallback = 0) => {
  const n = Number.parseInt(s ?? "", 10);
  return Number.isFinite(n) ? n : fallback;
};

/** Finds `name(args)` in a script and returns its arguments, or null. */
function call(script: string, name: string): string[] | null {
  const m = new RegExp(`\\b${name}\\s*\\(([\\s\\S]*?)\\)\\s*;?\\s*$`).exec(script.trim());
  return m ? splitArgs(m[1] ?? "") : null;
}

function parseFormat(script: string): Format | null {
  let a = call(script, "AFNumber_Format");
  if (a)
    return {
      kind: "number",
      decimals: int(a[0]),
      sepStyle: int(a[1]),
      negStyle: int(a[2]),
      currency: unquote(a[4]) ?? "",
      prepend: (a[5] ?? "true").trim() !== "false",
    };
  if ((a = call(script, "AFPercent_Format")))
    return { kind: "percent", decimals: int(a[0]), sepStyle: int(a[1]) };
  if ((a = call(script, "AFDate_FormatEx"))) return { kind: "date", pattern: unquote(a[0]) ?? "mm/dd/yyyy" };
  if ((a = call(script, "AFDate_Format")))
    return { kind: "date", pattern: DATE_FORMATS[int(a[0])] ?? "m/d/yy" };
  if ((a = call(script, "AFTime_FormatEx"))) return { kind: "date", pattern: unquote(a[0]) ?? "HH:MM" };
  if ((a = call(script, "AFTime_Format")))
    return { kind: "date", pattern: TIME_FORMATS[int(a[0])] ?? "HH:MM" };
  if ((a = call(script, "AFSpecial_Format"))) return { kind: "special", style: int(a[0]) };
  return null;
}

function parseKeystroke(script: string): Keystroke | null | undefined {
  if (/\bAF(Number|Percent)_Keystroke\s*\(/.test(script)) return "number";
  if (/\bAFSpecial_Keystroke(Ex)?\s*\(/.test(script)) return "special";
  if (/\bAF(Date|Time)_Keystroke(Ex)?\s*\(/.test(script)) return null; // no filtering
  return undefined; // not a built-in
}

function parseCalculation(script: string): Calculation | null {
  const a = call(script, "AFSimple_Calculate");
  const op = unquote(a?.[0])?.toUpperCase();
  if (!a || !op || !["SUM", "AVG", "PRD", "MIN", "MAX"].includes(op)) return null;
  const rest = a.slice(1).join(",");
  const names = [...rest.matchAll(/(["'])((?:\\.|(?!\1).)*)\1/g)].map((m) =>
    (m[2] ?? "").replace(/\\(.)/g, "$1"),
  );
  // A single string can also list the fields, comma-separated.
  const fields = names.length === 1 ? (names[0] ?? "").split(",").map((s) => s.trim()) : names;
  return { op: op as Calculation["op"], fields: fields.filter(Boolean) };
}

/** Reads a field's `actions` (trigger → scripts) into what the app supports. */
export function parseScripts(actions: Readonly<Record<string, readonly string[]>>): FieldScripts {
  const out: FieldScripts = { format: null, keystroke: null, calculate: null, unsupported: false };
  for (const script of actions.Format ?? []) {
    const f = parseFormat(script);
    if (f) out.format = f;
    else if (script.trim()) out.unsupported = true;
  }
  for (const script of actions.Keystroke ?? []) {
    const k = parseKeystroke(script);
    if (k === undefined) out.unsupported = script.trim() !== "" || out.unsupported;
    else out.keystroke = k;
  }
  for (const script of actions.Calculate ?? []) {
    const c = parseCalculation(script);
    if (c) out.calculate = c;
    else if (script.trim()) out.unsupported = true;
  }
  return out;
}

/** Reads a number the way Acrobat does (ignores currency symbols and grouping). */
export function toNumber(text: string, sepStyle = 0): number | null {
  let s = text.trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || s.includes("-");
  // Comma-decimal styles use "," for decimals and "." (or space) for thousands.
  if (sepStyle === 2 || sepStyle === 3) s = s.replace(/\./g, "").replace(",", ".");
  s = s.replace(/[^\d.]/g, "");
  if (!s || s === ".") return null;
  const n = Number.parseFloat(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

function group(intPart: string, sep: string): string {
  return sep ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, sep) : intPart;
}

function formatNumber(n: number, decimals: number, sepStyle: number): string {
  const fixed = Math.abs(n).toFixed(Math.max(0, Math.min(10, decimals)));
  const [intPart = "0", frac] = fixed.split(".");
  const [thousands, decimal] = (
    [
      [",", "."],
      ["", "."],
      [".", ","],
      ["", ","],
      ["'", "."],
    ] as const
  )[sepStyle] ?? [",", "."];
  return group(intPart, thousands) + (frac ? decimal + frac : "");
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

/** Formats a date with Acrobat's pattern letters (yyyy yy mmmm mmm mm m dd d HH H hh h MM ss tt). */
export function formatDate(date: Date, pattern: string): string {
  const h = date.getHours();
  const tokens: Record<string, string> = {
    yyyy: String(date.getFullYear()),
    yy: pad(date.getFullYear() % 100),
    mmmm: MONTHS[date.getMonth()] ?? "",
    mmm: (MONTHS[date.getMonth()] ?? "").slice(0, 3),
    mm: pad(date.getMonth() + 1),
    m: String(date.getMonth() + 1),
    dddd: date.toLocaleDateString("en-US", { weekday: "long" }),
    ddd: date.toLocaleDateString("en-US", { weekday: "short" }),
    dd: pad(date.getDate()),
    d: String(date.getDate()),
    HH: pad(h),
    H: String(h),
    hh: pad(h % 12 || 12),
    h: String(h % 12 || 12),
    MM: pad(date.getMinutes()),
    M: String(date.getMinutes()),
    ss: pad(date.getSeconds()),
    s: String(date.getSeconds()),
    tt: h < 12 ? "am" : "pm",
    t: h < 12 ? "a" : "p",
  };
  return pattern.replace(
    /yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|HH|H|hh|h|MM|M|ss|s|tt|t/g,
    (t) => tokens[t] ?? t,
  );
}

/**
 * Reads a date typed by the user: ISO (2024-03-07), month names (Mar 7 2024), or numbers in
 * the order the field's pattern uses (e.g. d/m/y for "dd.mm.yyyy").
 */
export function parseDate(text: string, pattern: string): Date | null {
  const s = text.trim();
  if (!s) return null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (iso) {
    const [, y, mo, d, hh, mi, ss] = iso;
    return valid(int(y), int(mo) - 1, int(d), int(hh), int(mi), int(ss));
  }
  const nums = [...s.matchAll(/\d+/g)].map((m) => int(m[0]));
  const monthName = MONTHS.findIndex((m) => new RegExp(`\\b${m.slice(0, 3)}`, "i").test(s));
  // Date parts in the pattern's order (lowercase m/d/y; "MM" is minutes). None: a time format.
  const order = (pattern.match(/y+|m+|d+/g) ?? []).map((t) => t.charAt(0));
  const parts: Record<string, number> = {};
  let i = 0;
  for (const t of order) {
    if (t === "m" && monthName >= 0) {
      parts.m = monthName + 1;
      continue;
    }
    if (i < nums.length) parts[t] = nums[i++] ?? 0;
  }
  const time = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m?)?/i.exec(s);
  let hours = time ? int(time[1]) : 0;
  if (time?.[4]) hours = (hours % 12) + (time[4].toLowerCase().startsWith("p") ? 12 : 0);
  const now = new Date();
  let year = parts.y ?? now.getFullYear();
  if (year < 100) year += year < 50 ? 2000 : 1900;
  if (!order.length || (parts.m === undefined && parts.d === undefined)) {
    // Time only.
    if (!time) return null;
    return valid(now.getFullYear(), now.getMonth(), now.getDate(), hours, int(time[2]), int(time[3]));
  }
  return valid(
    year,
    (parts.m ?? 1) - 1,
    parts.d ?? 1,
    hours,
    time ? int(time[2]) : 0,
    time ? int(time[3]) : 0,
  );
}

function valid(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date | null {
  const date = new Date(y, mo, d, h, mi, s);
  return date.getFullYear() === y && date.getMonth() === mo && date.getDate() === d ? date : null;
}

/** The text a formatted field shows for `value` (null: show the value as typed). */
export function formatValue(format: Format, value: string): string | null {
  if (!value.trim()) return null;
  switch (format.kind) {
    case "number": {
      const n = toNumber(value, format.sepStyle);
      if (n === null) return null;
      const body = formatNumber(n, format.decimals, format.sepStyle);
      const money = format.currency
        ? format.prepend
          ? format.currency + body
          : body + format.currency
        : body;
      if (n >= 0) return money;
      return format.negStyle === 2 || format.negStyle === 3 ? `(${money})` : `-${money}`;
    }
    case "percent": {
      const n = toNumber(value, format.sepStyle);
      return n === null ? null : `${formatNumber(n * 100, format.decimals, format.sepStyle)}%`;
    }
    case "date": {
      const date = parseDate(value, format.pattern);
      return date ? formatDate(date, format.pattern) : null;
    }
    case "special": {
      const digits = value.replace(/\D/g, "");
      const shapes: Record<number, [number, (d: string) => string]> = {
        0: [5, (d) => d],
        1: [9, (d) => `${d.slice(0, 5)}-${d.slice(5)}`],
        2: [10, (d) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`],
        3: [9, (d) => `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`],
      };
      const shape = shapes[format.style];
      if (shape?.[0] !== digits.length) return null;
      return shape[1](digits);
    }
  }
}

/** Whether `next` is acceptable while typing in a field with this keystroke filter. */
export function acceptsKeystroke(keystroke: Keystroke | null, next: string): boolean {
  if (keystroke === "number") return /^[\d\s.,'$€£¥%()+-]*$/.test(next);
  if (keystroke === "special") return /^[\d\s().+-]*$/.test(next);
  return true;
}

/** Computes a calculation from the current text of the fields it uses. */
export function calculate(calc: Calculation, textOf: (name: string) => string): string {
  const nums = calc.fields.map((name) => toNumber(textOf(name)) ?? 0);
  let result: number;
  switch (calc.op) {
    case "SUM":
      result = nums.reduce((a, b) => a + b, 0);
      break;
    case "PRD":
      result = nums.reduce((a, b) => a * b, 1);
      break;
    case "AVG":
      result = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
      break;
    case "MIN":
      result = nums.length ? Math.min(...nums) : 0;
      break;
    case "MAX":
      result = nums.length ? Math.max(...nums) : 0;
      break;
  }
  // Avoid binary noise like 0.30000000000000004.
  return String(Math.round(result * 1e10) / 1e10);
}
