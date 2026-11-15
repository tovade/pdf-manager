/**
 * Coordinate systems
 * ------------------
 * - PDF user space: points, origin at the bottom-left of the page's view box (MediaBox /
 *   CropBox), y up, *unrotated*. All annotation geometry is stored in this space, so it's
 *   independent of zoom and of how the page is displayed, and the exporter can draw it as-is.
 * - Display space: points, origin at the top-left of the page *as displayed* (after
 *   /Rotate), y down. Multiply by `CSS_PER_PT * zoom` to get CSS pixels.
 */

export type Point = readonly [number, number];
export type Matrix = readonly [number, number, number, number, number, number];

export interface PageBox {
  /** User-space view box [x0, y0, x1, y1]. */
  view: readonly [number, number, number, number];
  /** Page /Rotate in degrees (any multiple of 90; normalized internally). */
  rotation: number;
}

export function normalizeRotation(r: number): 0 | 90 | 180 | 270 {
  const n = (((Math.round(r / 90) * 90) % 360) + 360) % 360;
  return n as 0 | 90 | 180 | 270;
}

/** Size of the page as displayed, in points. */
export function displaySize(box: PageBox): { width: number; height: number } {
  const [x0, y0, x1, y1] = box.view;
  const w = x1 - x0;
  const h = y1 - y0;
  const r = normalizeRotation(box.rotation);
  return r === 90 || r === 270 ? { width: h, height: w } : { width: w, height: h };
}

/**
 * Affine matrix [a, b, c, d, e, f] mapping user space → display space
 * (x' = a·x + c·y + e, y' = b·x + d·y + f), as used by SVG `matrix()`.
 */
export function userToDisplayMatrix(box: PageBox): Matrix {
  const [x0, y0, x1, y1] = box.view;
  switch (normalizeRotation(box.rotation)) {
    case 0:
      return [1, 0, 0, -1, -x0, y1];
    case 90:
      return [0, 1, 1, 0, -y0, -x0];
    case 180:
      return [-1, 0, 0, 1, x1, -y0];
    case 270:
      return [0, -1, -1, 0, y1, x1];
  }
}

export function applyMatrix(m: Matrix, [x, y]: Point): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export function invertMatrix(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function userToDisplay(box: PageBox, p: Point): [number, number] {
  return applyMatrix(userToDisplayMatrix(box), p);
}

export function displayToUser(box: PageBox, p: Point): [number, number] {
  return applyMatrix(invertMatrix(userToDisplayMatrix(box)), p);
}

/** Display point → CSS px at `scale` (= CSS_PER_PT · zoom), and back. */
export function displayToCss([x, y]: Point, scale: number): [number, number] {
  return [x * scale, y * scale];
}

export function cssToDisplay([x, y]: Point, scale: number): [number, number] {
  return [x / scale, y / scale];
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Axis-aligned rect spanning two points (any order). */
export function rectFromPoints(a: Point, b: Point): Rect {
  return {
    x: Math.min(a[0], b[0]),
    y: Math.min(a[1], b[1]),
    width: Math.abs(a[0] - b[0]),
    height: Math.abs(a[1] - b[1]),
  };
}

/**
 * Converts a user-space rect (x, y = min corner) to the display-space rect it covers.
 * Rotations are multiples of 90°, so axis-aligned rects stay axis-aligned.
 */
export function userRectToDisplay(box: PageBox, r: Rect): Rect {
  return rectFromPoints(userToDisplay(box, [r.x, r.y]), userToDisplay(box, [r.x + r.width, r.y + r.height]));
}

export function displayRectToUser(box: PageBox, r: Rect): Rect {
  return rectFromPoints(displayToUser(box, [r.x, r.y]), displayToUser(box, [r.x + r.width, r.y + r.height]));
}

export function boundsOf(points: readonly Point[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Snaps the vector a→b to the nearest 45° (for Shift-constrained lines). */
export function snap45(a: Point, b: Point): [number, number] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return [a[0] + Math.cos(angle) * len, a[1] + Math.sin(angle) * len];
}

/** Makes b the far corner of a square from a (for Shift-constrained rect/ellipse). */
export function squareFrom(a: Point, b: Point): [number, number] {
  const size = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  return [a[0] + Math.sign(b[0] - a[0] || 1) * size, a[1] + Math.sign(b[1] - a[1] || 1) * size];
}

/** The two arrowhead barb endpoints for an arrow ending at `tip` (shared with export). */
export function arrowHead(from: Point, tip: Point, width: number): [[number, number], [number, number]] {
  const len = Math.max(8, width * 4);
  const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const spread = Math.PI / 7;
  return [
    [tip[0] - len * Math.cos(angle - spread), tip[1] - len * Math.sin(angle - spread)],
    [tip[0] - len * Math.cos(angle + spread), tip[1] - len * Math.sin(angle + spread)],
  ];
}
