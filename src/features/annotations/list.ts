/** Grouping and ordering for the annotations panel (pure, unit-tested). */
import type { Annotation } from "@/lib/api";

import { displaySize, type PageBox } from "./geometry";
import { displayBounds, type Kind } from "./shapes";

export interface PageGroup {
  pageIndex: number;
  items: Annotation[];
}

/**
 * The document's annotations grouped by page, each page in reading order (top to bottom,
 * then left to right, as displayed). `boxOf` gives a page's box, or null if unknown.
 */
export function groupByPage(
  items: readonly Annotation[],
  boxOf: (pageIndex: number) => PageBox | null,
  kind: Kind | null,
): PageGroup[] {
  const byPage = new Map<number, { a: Annotation; x: number; y: number }[]>();
  for (const a of items) {
    if (kind && a.payload.kind !== kind) continue;
    const box = boxOf(a.pageIndex);
    const b = box ? displayBounds(a.payload, box) : { x: 0, y: 0 };
    const list = byPage.get(a.pageIndex) ?? [];
    list.push({ a, x: b.x, y: b.y });
    byPage.set(a.pageIndex, list);
  }
  return [...byPage.entries()]
    .sort(([p], [q]) => p - q)
    .map(([pageIndex, list]) => ({
      pageIndex,
      items: list.sort((m, n) => m.y - n.y || m.x - n.x || m.a.zIndex - n.a.zIndex).map((e) => e.a),
    }));
}

/** Kinds present in the document, in a stable order (for the type filter). */
export const KIND_ORDER: readonly Kind[] = [
  "note",
  "text",
  "highlighter",
  "pen",
  "rect",
  "ellipse",
  "line",
  "arrow",
];

/** The text an annotation carries (shown in the panel), if any. */
export function annotationText(a: Annotation): string | null {
  const p = a.payload;
  return p.kind === "note" || p.kind === "text" ? p.text : null;
}

/** Where to scroll to show an annotation: its top as a fraction of the page's height. */
export function annotationFraction(a: Annotation, box: PageBox): number {
  const b = displayBounds(a.payload, box);
  const { height } = displaySize(box);
  return height > 0 ? Math.min(1, Math.max(0, b.y / height)) : 0;
}
