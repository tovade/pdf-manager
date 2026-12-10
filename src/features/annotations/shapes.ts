/** Hit-testing, bounds and transforms for annotation payloads (pure, unit-tested). */
import type { AnnotationPayload } from "@/lib/api";

import {
  applyMatrix,
  boundsOf,
  displayRectToUser,
  displayToUser,
  invertMatrix,
  userRectToDisplay,
  userToDisplay,
  userToDisplayMatrix,
  type PageBox,
  type Point,
  type Rect,
} from "./geometry";

export type Kind = AnnotationPayload["kind"];
export type PayloadOf<K extends Kind> = Extract<AnnotationPayload, { kind: K }>;

/** Highlighter look (shared with the exporter). */
export const HIGHLIGHTER_OPACITY = 0.35;

function distanceToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  const rx = px - (ax + t * dx);
  const ry = py - (ay + t * dy);
  return rx * rx + ry * ry;
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  return Math.sqrt(distanceToSegmentSq(p[0], p[1], a[0], a[1], b[0], b[1]));
}

function hitsStrokePolyline(
  px: number,
  py: number,
  pts: readonly (readonly [number, number, number])[],
  threshold: number,
): boolean {
  const first = pts[0];
  if (!first) return false;
  const thresh2 = threshold * threshold;
  if (pts.length === 1) {
    const dx = px - first[0];
    const dy = py - first[1];
    return dx * dx + dy * dy <= thresh2;
  }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (!a || !b) continue;
    // Fast per-segment AABB reject before projecting.
    const minX = a[0] < b[0] ? a[0] : b[0];
    const maxX = a[0] > b[0] ? a[0] : b[0];
    if (px < minX - threshold || px > maxX + threshold) continue;
    const minY = a[1] < b[1] ? a[1] : b[1];
    const maxY = a[1] > b[1] ? a[1] : b[1];
    if (py < minY - threshold || py > maxY + threshold) continue;
    if (distanceToSegmentSq(px, py, a[0], a[1], b[0], b[1]) <= thresh2) return true;
  }
  return false;
}

const inRect = (p: Point, r: Rect, pad = 0) =>
  p[0] >= r.x - pad && p[0] <= r.x + r.width + pad && p[1] >= r.y - pad && p[1] <= r.y + r.height + pad;

/** Display-space rect of a text box (its x/y are the display top-left, in user space). */
export function textDisplayRect(box: PageBox, p: PayloadOf<"text">): Rect {
  const [x, y] = userToDisplay(box, [p.x, p.y]);
  return { x, y, width: p.width, height: p.height };
}

/** Side of a sticky note's icon in points (`NOTE_SIZE` in `pdf/export.rs`). */
export const NOTE_SIZE = 20;

/** Display-space rect of a sticky note's icon (its x/y are the icon's centre, in user space). */
export function noteDisplayRect(box: PageBox, p: PayloadOf<"note">): Rect {
  const [cx, cy] = userToDisplay(box, [p.x, p.y]);
  return { x: cx - NOTE_SIZE / 2, y: cy - NOTE_SIZE / 2, width: NOTE_SIZE, height: NOTE_SIZE };
}

/**
 * Whether user-space point `p` hits the annotation. `tolerance` is in points and gives thin
 * strokes a comfortable target.
 */
export function hitTest(payload: AnnotationPayload, box: PageBox, p: Point, tolerance: number): boolean {
  switch (payload.kind) {
    case "pen":
    case "highlighter":
      return hitsStrokePolyline(p[0], p[1], payload.points, payload.width / 2 + tolerance);
    case "line":
    case "arrow":
      return (
        distanceToSegment(p, [payload.x1, payload.y1], [payload.x2, payload.y2]) <=
        payload.width / 2 + tolerance
      );
    case "rect": {
      const r = payload;
      const pad = r.strokeWidth / 2 + tolerance;
      if (r.fill) return inRect(p, r, pad);
      if (!inRect(p, r, pad)) return false;
      const inner = { x: r.x + pad, y: r.y + pad, width: r.width - pad * 2, height: r.height - pad * 2 };
      return inner.width <= 0 || inner.height <= 0 || !inRect(p, inner);
    }
    case "ellipse": {
      const rx = payload.width / 2;
      const ry = payload.height / 2;
      if (rx <= 0 || ry <= 0) return false;
      const nx = (p[0] - (payload.x + rx)) / rx;
      const ny = (p[1] - (payload.y + ry)) / ry;
      const d = Math.hypot(nx, ny);
      if (payload.fill && d <= 1) return true;
      return Math.abs(d - 1) * Math.min(rx, ry) <= payload.strokeWidth / 2 + tolerance;
    }
    case "text":
      return inRect(userToDisplay(box, p), textDisplayRect(box, payload), tolerance);
    case "note":
      return inRect(userToDisplay(box, p), noteDisplayRect(box, payload), tolerance);
  }
}

/** Bounding box in display space (for selection outlines and handles). */
export function displayBounds(payload: AnnotationPayload, box: PageBox): Rect {
  const pad = (r: Rect, w: number) => ({
    x: r.x - w / 2,
    y: r.y - w / 2,
    width: r.width + w,
    height: r.height + w,
  });
  switch (payload.kind) {
    case "pen":
    case "highlighter":
      return pad(boundsOf(payload.points.map(([x, y]) => userToDisplay(box, [x, y]))), payload.width);
    case "line":
    case "arrow":
      return pad(
        boundsOf([
          userToDisplay(box, [payload.x1, payload.y1]),
          userToDisplay(box, [payload.x2, payload.y2]),
        ]),
        payload.width,
      );
    case "rect":
    case "ellipse":
      return pad(userRectToDisplay(box, payload), payload.strokeWidth);
    case "text":
      return textDisplayRect(box, payload);
    case "note":
      return noteDisplayRect(box, payload);
  }
}

/** Converts a display-space displacement into a user-space one (linear part only). */
export function displayDeltaToUser(box: PageBox, [dx, dy]: Point): [number, number] {
  const inv = invertMatrix(userToDisplayMatrix(box));
  const [ox, oy] = applyMatrix(inv, [0, 0]);
  const [x, y] = applyMatrix(inv, [dx, dy]);
  return [x - ox, y - oy];
}

/** Moves an annotation by a user-space offset. */
export function translate(payload: AnnotationPayload, dx: number, dy: number): AnnotationPayload {
  switch (payload.kind) {
    case "pen":
      return {
        ...payload,
        points: payload.points.map(([x, y, p]) => [x + dx, y + dy, p]),
        outline: payload.outline?.map(([x, y]) => [x + dx, y + dy]),
      };
    case "highlighter":
      return { ...payload, points: payload.points.map(([x, y, p]) => [x + dx, y + dy, p]) };
    case "line":
    case "arrow":
      return {
        ...payload,
        x1: payload.x1 + dx,
        y1: payload.y1 + dy,
        x2: payload.x2 + dx,
        y2: payload.y2 + dy,
      };
    case "rect":
    case "ellipse":
    case "text":
    case "note":
      return { ...payload, x: payload.x + dx, y: payload.y + dy };
  }
}

/** Resizes a rect/ellipse to a new display-space rect. */
export function resizeShape<K extends "rect" | "ellipse">(
  payload: PayloadOf<K>,
  box: PageBox,
  display: Rect,
): PayloadOf<K> {
  const r = displayRectToUser(box, display);
  return { ...payload, x: r.x, y: r.y, width: r.width, height: r.height };
}

/** Moves a text box so its display top-left is at `display` (x, y) with the given width. */
export function placeText(payload: PayloadOf<"text">, box: PageBox, display: Rect): PayloadOf<"text"> {
  const [x, y] = displayToUser(box, [display.x, display.y]);
  return { ...payload, x, y, width: display.width };
}

export const MIN_FONT_SIZE = 4;
export const MAX_FONT_SIZE = 144;

export type CornerHandle = "nw" | "ne" | "se" | "sw";

export const isCorner = (h: Handle): h is CornerHandle => h.length === 2;

/**
 * Scales a text box (font size and width together) from a corner drag, given the box's
 * display rect at drag start and the display-space drag delta. The opposite corner stays
 * fixed. Line breaks are preserved because width and font size scale by the same factor.
 */
export function scaleTextFromCorner(
  payload: PayloadOf<"text">,
  box: PageBox,
  start: Rect,
  handle: CornerHandle,
  dx: number,
  dy: number,
): PayloadOf<"text"> {
  const sx = handle.includes("w") ? -dx : dx;
  const sy = handle.includes("n") ? -dy : dy;
  const raw = (start.width + sx + start.height + sy) / (start.width + start.height);
  const fontSize = Math.min(
    MAX_FONT_SIZE,
    Math.max(MIN_FONT_SIZE, Math.round(payload.fontSize * raw * 2) / 2),
  );
  const f = fontSize / payload.fontSize;
  const width = start.width * f;
  const height = start.height * f;
  const x = handle.includes("w") ? start.x + start.width - width : start.x;
  const y = handle.includes("n") ? start.y + start.height - height : start.y;
  return placeText({ ...payload, fontSize }, box, { x, y, width, height });
}

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** Applies a handle drag (display-space delta) to a display rect; keeps a minimum size. */
export function dragHandle(r: Rect, handle: Handle, dx: number, dy: number, min = 4): Rect {
  let { x, y, width, height } = r;
  if (handle.includes("w")) {
    const nx = Math.min(x + dx, x + width - min);
    width += x - nx;
    x = nx;
  }
  if (handle.includes("e")) width = Math.max(min, width + dx);
  if (handle.includes("n")) {
    const ny = Math.min(y + dy, y + height - min);
    height += y - ny;
    y = ny;
  }
  if (handle.includes("s")) height = Math.max(min, height + dy);
  return { x, y, width, height };
}

export function handlePosition(r: Rect, h: Handle): [number, number] {
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const x = h.includes("w") ? r.x : h.includes("e") ? r.x + r.width : cx;
  const y = h.includes("n") ? r.y : h.includes("s") ? r.y + r.height : cy;
  return [x, y];
}
