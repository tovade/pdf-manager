/**
 * What a filled form field looks like, as annotation payloads (user space). The same
 * payloads are drawn on screen and by the exporter (`pdf/export.rs`), which removes the
 * PDF's own widget and draws these instead, so the export matches the screen.
 */

import type { AnnotationPayload, FormFieldValue, FormValue } from "@/lib/api";
import {
  displayToUser,
  normalizeRotation,
  userRectToDisplay,
  type Point,
  type Rect,
} from "@/features/annotations/geometry";
import {
  LINE_HEIGHT,
  TEXT_PADDING,
  textBoxHeight,
  wrapText,
  type Measure,
} from "@/features/annotations/text-layout";

import { penOutline, type StrokePoint } from "@/features/annotations/freehand";

import type { FieldWidget, FormField } from "./fields";

export const FIELD_BACKGROUND = "#ffffff";
export const FIELD_BORDER = "#9ca3af";
export const FIELD_BORDER_WIDTH = 0.75;
export const MARK_COLOR = "#111827";
export const TEXT_COLOR = "#000000";
export const MIN_FIELD_FONT = 4;
export const MAX_AUTO_FONT = 12;
export const AUTO_MULTILINE_FONT = 10;

/** Measuring function for a given font size. */
export type MeasureFor = (fontSize: number) => Measure;

export function widgetDisplayRect(w: Pick<FieldWidget, "rect" | "box">): Rect {
  const [x0, y0, x1, y1] = w.rect;
  return userRectToDisplay(w.box, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
}

/** Text shown for a value (choice values show their labels). */
export function displayText(field: FormField, value: FormValue): string {
  if (value.kind === "text") return value.value;
  if (value.kind === "choice")
    return value.selected.map((v) => field.options.find((o) => o.value === v)?.label ?? v).join(", ");
  return "";
}

/**
 * Font size for a widget: the field's own size, or (when automatic) one that fits the
 * widget's height and, for single-line fields, the text's width.
 */
export function fieldFontSize(
  field: FormField,
  w: FieldWidget,
  text: string,
  measureFor: MeasureFor,
): number {
  const d = widgetDisplayRect(w);
  if (w.fontSize > 0) return w.fontSize;
  if (field.multiline) return AUTO_MULTILINE_FONT;
  let size = Math.min(MAX_AUTO_FONT, Math.max(MIN_FIELD_FONT, (d.height - 2) / LINE_HEIGHT));
  const room = d.width - TEXT_PADDING * 2;
  const width = text ? measureFor(size)(text) : 0;
  if (width > room && width > 0) size = Math.max(MIN_FIELD_FONT, size * (room / width));
  return Math.round(size * 100) / 100;
}

/**
 * The text box (display space) and wrapped lines for a text/choice widget. Single-line
 * text is centered vertically and aligned like the field; multi-line text starts at the top.
 */
export function textLayout(field: FormField, w: FieldWidget, text: string, measureFor: MeasureFor) {
  const d = widgetDisplayRect(w);
  const fontSize = fieldFontSize(field, w, text, measureFor);
  const measure = measureFor(fontSize);
  if (field.multiline && field.kind === "text") {
    const lines = wrapText(text, d.width - TEXT_PADDING * 2, measure);
    return {
      fontSize,
      lines,
      left: d.x,
      top: d.y,
      width: d.width,
      height: textBoxHeight(lines.length, fontSize),
    };
  }
  const height = textBoxHeight(1, fontSize);
  const free = Math.max(0, d.width - TEXT_PADDING * 2 - measure(text));
  return {
    fontSize,
    lines: [text],
    left: d.x + (free * w.align) / 2,
    top: d.y + (d.height - height) / 2,
    width: d.width,
    height,
  };
}

function background(field: FormField, w: FieldWidget): AnnotationPayload {
  const [x0, y0, x1, y1] = w.rect;
  const shape = {
    x: x0,
    y: y0,
    width: x1 - x0,
    height: y1 - y0,
    stroke: FIELD_BORDER,
    fill: FIELD_BACKGROUND,
    strokeWidth: FIELD_BORDER_WIDTH,
  };
  return field.kind === "radio" ? { kind: "ellipse", ...shape } : { kind: "rect", ...shape };
}

/** Maps points in the widget's display space to user space. */
const toUser = (w: FieldWidget, p: Point) => displayToUser(w.box, p);

function checkMark(w: FieldWidget): AnnotationPayload[] {
  const d = widgetDisplayRect(w);
  const s = Math.min(d.width, d.height);
  const cx = d.x + d.width / 2;
  const cy = d.y + d.height / 2;
  const width = Math.max(1, s * 0.12);
  const [a, b, c] = [
    toUser(w, [cx - 0.28 * s, cy + 0.02 * s]),
    toUser(w, [cx - 0.08 * s, cy + 0.22 * s]),
    toUser(w, [cx + 0.3 * s, cy - 0.24 * s]),
  ];
  return [
    { kind: "line", x1: a[0], y1: a[1], x2: b[0], y2: b[1], color: MARK_COLOR, width },
    { kind: "line", x1: b[0], y1: b[1], x2: c[0], y2: c[1], color: MARK_COLOR, width },
  ];
}

function radioDot(w: FieldWidget): AnnotationPayload {
  const [x0, y0, x1, y1] = w.rect;
  const r = Math.min(x1 - x0, y1 - y0) * 0.25;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return {
    kind: "ellipse",
    x: cx - r,
    y: cy - r,
    width: 2 * r,
    height: 2 * r,
    stroke: MARK_COLOR,
    fill: MARK_COLOR,
    strokeWidth: 0,
  };
}

/** Pen width of a drawn signature, relative to the field's height. */
export const SIGNATURE_WIDTH = 0.045;

/** Signature strokes (x/y from 0 to 1 across the field as displayed) as pen payloads. */
function signatureStrokes(
  w: FieldWidget,
  strokes: readonly (readonly (readonly [number, number, number])[])[],
) {
  const d = widgetDisplayRect(w);
  const width = Math.max(0.6, d.height * SIGNATURE_WIDTH);
  return strokes
    .filter((s) => s.length > 0)
    .map((s): AnnotationPayload => {
      const points: StrokePoint[] = s.map(([x, y, p]) => {
        const [ux, uy] = toUser(w, [d.x + x * d.width, d.y + y * d.height]);
        return [ux, uy, p];
      });
      return { kind: "pen", points, color: MARK_COLOR, width, outline: penOutline(points, width) };
    });
}

/** Payloads drawing `value` in widget `w` (background first). */
export function widgetDrawing(
  field: FormField,
  w: FieldWidget,
  value: FormValue,
  measureFor: MeasureFor,
): AnnotationPayload[] {
  // A signature is just its strokes; every other field gets a background.
  const out: AnnotationPayload[] = value.kind === "signature" ? [] : [background(field, w)];
  switch (value.kind) {
    case "signature":
      out.push(...signatureStrokes(w, value.strokes));
      break;
    case "checkbox":
      if (value.checked) out.push(...checkMark(w));
      break;
    case "radio":
      if (value.selected !== null && value.selected === w.exportValue) out.push(radioDot(w));
      break;
    case "text":
    case "choice": {
      const text = displayText(field, value);
      if (!text) break;
      const t = textLayout(field, w, text, measureFor);
      const [x, y] = toUser(w, [t.left, t.top]);
      out.push({
        kind: "text",
        x,
        y,
        width: t.width,
        height: t.height,
        text,
        fontSize: t.fontSize,
        color: TEXT_COLOR,
        lines: t.lines,
        rotation: normalizeRotation(w.box.rotation),
      });
      break;
    }
  }
  return out;
}

/** The saved form of a field's value: the value plus what to draw for each widget. */
export function toSaved(field: FormField, value: FormValue, measureFor: MeasureFor): FormFieldValue {
  return {
    fieldName: field.name,
    value,
    widgets: field.widgets.map((w) => ({
      pageIndex: w.pageIndex,
      rect: w.rect,
      drawing: widgetDrawing(field, w, value, measureFor),
    })),
  };
}
