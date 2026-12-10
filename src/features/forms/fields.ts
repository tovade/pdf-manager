/**
 * Form fields (AcroForm) as the viewer sees them, built from pdf.js widget annotations.
 * pdf.js returns untyped objects, so they're read defensively here.
 */

import type { FormValue } from "@/lib/api";

import { parseScripts, type FieldScripts } from "./acrobat";
import type { PageBox } from "@/features/annotations/geometry";

export type FieldKind = FormValue["kind"];

/** One on-page appearance of a field. */
export interface FieldWidget {
  /** pdf.js annotation id (e.g. "12R"): the key in `pdf.annotationStorage`. */
  annotationId: string;
  pageIndex: number;
  /** User-space rect [x0, y0, x1, y1] (normalized: x0 < x1, y0 < y1). */
  rect: [number, number, number, number];
  /** The page's view box and rotation (for drawing and placing the input). */
  box: PageBox;
  /** Font size from the field's default appearance; 0 = automatic. */
  fontSize: number;
  /** 0 left, 1 center, 2 right. */
  align: 0 | 1 | 2;
  /** Checkbox "on" value or radio button value. */
  exportValue: string | null;
}

export interface ChoiceOption {
  value: string;
  label: string;
}

/** Generic family for the field's default-appearance font (used while typing). */
export type FontFamily = "sans" | "serif" | "mono";

export interface FormField {
  name: string;
  kind: FieldKind;
  widgets: FieldWidget[];
  /** The value stored in the PDF itself. */
  initial: FormValue;
  readOnly: boolean;
  multiline: boolean;
  maxLength: number | null;
  /** Comb field: `maxLength` characters spread over equal boxes. */
  comb: boolean;
  font: FontFamily;
  /** Text color from the field's default appearance (CSS), if any. */
  color: string | null;
  /** The field's scripts by trigger ("Format", "Keystroke", "Calculate", …). */
  actions: Record<string, string[]>;
  /** The built-in Acrobat scripts among them (formats, filters, calculations). */
  scripts: FieldScripts;
  options: ChoiceOption[];
  /** Choice fields: a drop-down (combo) rather than a list. */
  combo: boolean;
  multiSelect: boolean;
}

type Raw = Record<string, unknown>;

const isRecord = (v: unknown): v is Raw => typeof v === "object" && v !== null;
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean => v === true;

function rectOf(v: unknown): FieldWidget["rect"] | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const [a, b, c, d] = v.map(num);
  if (a == null || b == null || c == null || d == null) return null;
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

function kindOf(raw: Raw): FieldKind | null {
  switch (raw.fieldType) {
    case "Tx":
      return "text";
    case "Ch":
      return "choice";
    case "Btn":
      if (bool(raw.checkBox)) return "checkbox";
      if (bool(raw.radioButton)) return "radio";
      return null; // push buttons
    case "Sig":
      return "signature";
    default:
      return null;
  }
}

function optionsOf(v: unknown): ChoiceOption[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((o: unknown) => {
    if (!isRecord(o)) return [];
    const value = str(o.exportValue) ?? str(o.displayValue);
    if (value === null) return [];
    return [{ value, label: str(o.displayValue) ?? value }];
  });
}

/** Option positions of the given values (export values), in option order. */
export function optionIndices(options: readonly ChoiceOption[], selected: readonly string[]): number[] {
  return options.flatMap((o, i) => (selected.includes(o.value) ? [i] : []));
}

function fontOf(name: string | null): FontFamily {
  const n = (name ?? "").toLowerCase();
  if (/^(cour|courier)|mono/.test(n)) return "mono";
  if (/^(tiro|times)|serif|roman/.test(n) && !n.includes("sans")) return "serif";
  return "sans";
}

function colorOf(v: unknown): string | null {
  if (!v || typeof v !== "object" || !("length" in v)) return null;
  const [r, g, b] = Array.from(v as ArrayLike<unknown>).map(num);
  if (r == null || g == null || b == null) return null;
  return `rgb(${String(r)}, ${String(g)}, ${String(b)})`;
}

/** pdf.js gives actions as a Map (or a plain object): trigger → script strings. */
function actionsOf(v: unknown): Record<string, string[]> {
  const entries: [unknown, unknown][] =
    v instanceof Map ? [...(v as Map<unknown, unknown>)] : isRecord(v) ? Object.entries(v) : [];
  const out: Record<string, string[]> = {};
  for (const [k, list] of entries) {
    if (typeof k === "string" && Array.isArray(list)) out[k] = list.flatMap((s) => str(s) ?? []);
  }
  return out;
}

function valueOf(
  kind: FieldKind,
  raw: Raw,
  exportValue: string | null,
  options: readonly ChoiceOption[],
): FormValue {
  const v = raw.fieldValue;
  // Buttons are off when the value is missing, empty or "Off".
  const on = str(v) && v !== "Off" ? (v as string) : null;
  switch (kind) {
    case "text":
      return { kind, value: str(v) ?? "" };
    case "checkbox":
      return { kind, checked: on !== null && (exportValue === null || on === exportValue) };
    case "radio":
      return { kind, selected: on };
    case "choice": {
      const selected = Array.isArray(v) ? v.flatMap((x) => str(x) ?? []) : str(v) ? [v as string] : [];
      return { kind, selected, indices: optionIndices(options, selected) };
    }
    case "signature":
      return { kind, strokes: [] };
  }
}

export interface ParsedWidget {
  name: string;
  kind: FieldKind;
  widget: FieldWidget;
  raw: Raw;
}

/** Reads one pdf.js annotation; returns null for anything that isn't a fillable widget. */
export function parseWidget(raw: unknown, pageIndex: number, box: PageBox): ParsedWidget | null {
  if (!isRecord(raw) || raw.subtype !== "Widget" || bool(raw.hidden)) return null;
  const kind = kindOf(raw);
  const name = str(raw.fieldName);
  const rect = rectOf(raw.rect);
  if (!kind || !name || !rect) return null;
  const da = isRecord(raw.defaultAppearanceData) ? raw.defaultAppearanceData : {};
  const align = num(raw.textAlignment);
  const exportValue =
    kind === "radio" ? str(raw.buttonValue) : kind === "checkbox" ? str(raw.exportValue) : null;
  return {
    name,
    kind,
    raw,
    widget: {
      annotationId: str(raw.id) ?? "",
      pageIndex,
      rect,
      box,
      fontSize: Math.max(0, num(da.fontSize) ?? 0),
      align: align === 1 || align === 2 ? align : 0,
      exportValue,
    },
  };
}

/** Groups widgets into fields by name (a field can appear several times, even across pages). */
export function groupFields(parsed: readonly ParsedWidget[]): FormField[] {
  const fields = new Map<string, FormField>();
  for (const p of parsed) {
    const existing = fields.get(p.name);
    if (existing) {
      if (existing.kind === p.kind) existing.widgets.push(p.widget);
      continue;
    }
    const maxLen = num(p.raw.maxLen);
    const options = optionsOf(p.raw.options);
    const da = isRecord(p.raw.defaultAppearanceData) ? p.raw.defaultAppearanceData : {};
    const actions = actionsOf(p.raw.actions);
    fields.set(p.name, {
      name: p.name,
      kind: p.kind,
      widgets: [p.widget],
      initial: valueOf(p.kind, p.raw, p.widget.exportValue, options),
      readOnly: bool(p.raw.readOnly),
      multiline: bool(p.raw.multiLine),
      maxLength: maxLen && maxLen > 0 ? maxLen : null,
      comb: bool(p.raw.comb) && !!maxLen && maxLen > 0,
      font: fontOf(str(da.fontName)),
      color: colorOf(da.fontColor),
      actions,
      scripts: parseScripts(actions),
      options,
      combo: bool(p.raw.combo),
      multiSelect: bool(p.raw.multiSelect),
    });
  }
  return [...fields.values()];
}

/** A push button that resets fields (its "Reset form" action). */
export interface ResetButton {
  annotationId: string;
  pageIndex: number;
  rect: [number, number, number, number];
  box: PageBox;
  /** Field names and object ids listed by the action. */
  names: string[];
  ids: string[];
  /** true: reset the listed fields; false: reset all fields except them. */
  include: boolean;
}

/** Reads a push button with a "Reset form" action; null for anything else. */
export function parseResetButton(raw: unknown, pageIndex: number, box: PageBox): ResetButton | null {
  if (!isRecord(raw) || raw.subtype !== "Widget" || bool(raw.hidden)) return null;
  if (raw.fieldType !== "Btn" || !bool(raw.pushButton) || !isRecord(raw.resetForm)) return null;
  const rect = rectOf(raw.rect);
  if (!rect) return null;
  const list = (v: unknown) => (Array.isArray(v) ? v.flatMap((x) => str(x) ?? []) : []);
  return {
    annotationId: str(raw.id) ?? "",
    pageIndex,
    rect,
    box,
    names: list(raw.resetForm.fields),
    ids: list(raw.resetForm.refs),
    include: raw.resetForm.include !== false,
  };
}

/** The fields a reset button resets (all fields if it lists none). */
export function resetTargets(fields: readonly FormField[], reset: ResetButton): FormField[] {
  if (!reset.names.length && !reset.ids.length) return [...fields];
  const listed = (f: FormField) =>
    reset.names.some((n) => f.name === n || f.name.startsWith(`${n}.`)) ||
    f.widgets.some((w) => reset.ids.includes(w.annotationId));
  return fields.filter((f) => listed(f) === reset.include);
}

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameNumbers(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function sameValue(a: FormValue, b: FormValue): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "text":
      return b.kind === "text" && a.value === b.value;
    case "checkbox":
      return b.kind === "checkbox" && a.checked === b.checked;
    case "radio":
      return b.kind === "radio" && a.selected === b.selected;
    case "choice":
      return b.kind === "choice" && sameStrings(a.selected, b.selected) && sameNumbers(a.indices, b.indices);
    case "signature": {
      if (b.kind !== "signature" || a.strokes.length !== b.strokes.length) return false;
      for (let i = 0; i < a.strokes.length; i++) {
        const sa = a.strokes[i];
        const sb = b.strokes[i];
        if (!sa || !sb) return false;
        if (sa.length !== sb.length) return false;
        for (let j = 0; j < sa.length; j++) {
          const pa = sa[j];
          const pb = sb[j];
          if (!pa || !pb) return false;
          if (pa[0] !== pb[0] || pa[1] !== pb[1] || pa[2] !== pb[2]) return false;
        }
      }
      return true;
    }
  }
}
