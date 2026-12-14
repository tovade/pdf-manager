/** Page geometry and zoom math for the viewer (pure, unit-tested). */

/** CSS pixels per PDF point at 100% zoom (96 dpi / 72 pt per inch), like other viewers. */
export const CSS_PER_PT = 96 / 72;
export const PAGE_GAP = 16;
export const PAGE_PADDING = 24;

export const ZOOM_STEPS = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5,
] as const;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 5;

export type FitMode = "width" | "page" | null;

/** Size of a page as displayed (after /Rotate), in PDF points. */
export interface PageSize {
  width: number;
  height: number;
}

export function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

/**
 * Zoom multiplier for one Ctrl/⌘ + wheel event.
 *
 * A touchpad pinch arrives as a stream of ctrl+wheel events whose `deltaY` is
 * `-100 · ln(scale)` (Chromium/WebKit), so `exp(-deltaY / 100)` follows the fingers exactly.
 * A real mouse wheel (Ctrl held) sends ~100px per notch, which gets a gentler curve.
 */
export function wheelZoomFactor(deltaY: number, deltaMode: number, pinch: boolean): number {
  if (pinch) return Math.exp(-deltaY / 100);
  return Math.exp(-deltaY * (deltaMode === 1 ? 0.05 : 0.002));
}

export function zoomIn(z: number): number {
  return ZOOM_STEPS.find((s) => s > z + 1e-3) ?? MAX_ZOOM;
}

export function zoomOut(z: number): number {
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
    const s = ZOOM_STEPS[i];
    if (s !== undefined && s < z - 1e-3) return s;
  }
  return MIN_ZOOM;
}

/** Width (in PDF points) of the widest page, or 0 for an empty list. */
export function maxPageWidth(pages: readonly PageSize[]): number {
  let maxW = 0;
  for (const p of pages) if (p.width > maxW) maxW = p.width;
  return maxW;
}

/** Zoom that fits the widest page (or the tallest page, for "page") into the viewport. */
export function fitZoom(
  mode: Exclude<FitMode, null>,
  pages: readonly PageSize[],
  viewportW: number,
  viewportH: number,
): number {
  if (!pages.length || viewportW <= 0) return 1;
  const maxW = maxPageWidth(pages);
  const byWidth = (viewportW - PAGE_PADDING * 2) / (maxW * CSS_PER_PT);
  if (mode === "width") return clampZoom(byWidth);
  const first = pages[0] ?? { width: 1, height: 1 };
  const byHeight = (viewportH - PAGE_PADDING * 2) / (first.height * CSS_PER_PT);
  return clampZoom(Math.min(byWidth, byHeight));
}

/** Top offset (CSS px, including top padding) of every page, plus the total height. */
export function pageOffsets(pages: readonly PageSize[], zoom: number): { offsets: number[]; total: number } {
  const offsets: number[] = [];
  let y = PAGE_PADDING;
  for (const p of pages) {
    offsets.push(y);
    y += p.height * CSS_PER_PT * zoom + PAGE_GAP;
  }
  return { offsets, total: y - PAGE_GAP + PAGE_PADDING };
}

/** Index of the page containing vertical position `y` (binary search). */
export function pageAt(offsets: readonly number[], y: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((offsets[mid] ?? 0) <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A scroll position expressed independently of zoom: page + fraction into that page. */
export interface ScrollAnchor {
  page: number;
  fraction: number;
  /** Where in the viewport (px from its top) the anchor sits. */
  viewportY: number;
}

export function anchorAt(
  pages: readonly PageSize[],
  zoom: number,
  scrollTop: number,
  viewportY: number,
  precomputedOffsets?: readonly number[],
): ScrollAnchor {
  const offsets = precomputedOffsets ?? pageOffsets(pages, zoom).offsets;
  const y = scrollTop + viewportY;
  const page = pageAt(offsets, y);
  const height = (pages[page]?.height ?? 1) * CSS_PER_PT * zoom;
  const fraction = Math.min(1, Math.max(0, (y - (offsets[page] ?? 0)) / height));
  return { page, fraction, viewportY };
}

/** scrollTop that puts `anchor` back at the same viewport position at a new zoom. */
export function scrollTopFor(
  pages: readonly PageSize[],
  zoom: number,
  anchor: ScrollAnchor,
  precomputedOffsets?: readonly number[],
): number {
  const offsets = precomputedOffsets ?? pageOffsets(pages, zoom).offsets;
  const height = (pages[anchor.page]?.height ?? 0) * CSS_PER_PT * zoom;
  return Math.max(0, (offsets[anchor.page] ?? 0) + anchor.fraction * height - anchor.viewportY);
}

/**
 * Device-pixel scale for rendering a page canvas, capped so huge zoom levels don't allocate
 * enormous bitmaps (the CSS size stays the same; it just gets slightly softer).
 */
export function outputScale(cssW: number, cssH: number, dpr: number, maxPixels = 16_000_000): number {
  const want = dpr;
  const pixels = cssW * cssH * want * want;
  return pixels <= maxPixels ? want : Math.sqrt(maxPixels / (cssW * cssH));
}
