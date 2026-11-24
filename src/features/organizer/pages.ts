import type { Document, PageSpec } from "@/lib/api";
import { t } from "@/lib/i18n";

/** One page in the organizer: a page of a library document plus an extra rotation. */
export interface OrganizerPage {
  /** Unique within the organizer (the same source page can be added twice). */
  key: string;
  documentId: string;
  pageIndex: number;
  /** Extra clockwise rotation in degrees: 0, 90, 180 or 270. */
  rotate: number;
}

type Source = Pick<Document, "id" | "pageCount">;

let counter = 0;
const nextKey = () => `p${String(++counter)}`;

/** All pages of the given documents, in order. */
export function pagesOf(docs: readonly Source[]): OrganizerPage[] {
  return docs.flatMap((d) =>
    Array.from({ length: d.pageCount }, (_, pageIndex) => ({
      key: nextKey(),
      documentId: d.id,
      pageIndex,
      rotate: 0,
    })),
  );
}

export function appendDocument(pages: readonly OrganizerPage[], doc: Source): OrganizerPage[] {
  return [...pages, ...pagesOf([doc])];
}

export function removePages(pages: readonly OrganizerPage[], keys: ReadonlySet<string>): OrganizerPage[] {
  return pages.filter((p) => !keys.has(p.key));
}

export function rotatePages(
  pages: readonly OrganizerPage[],
  keys: ReadonlySet<string>,
  delta: 90 | -90,
): OrganizerPage[] {
  return pages.map((p) => (keys.has(p.key) ? { ...p, rotate: (((p.rotate + delta) % 360) + 360) % 360 } : p));
}

/**
 * Moves the pages in `moving` (keeping their relative order) to where `overKey` is. Dragging
 * down drops them after `overKey`, dragging up before it, like a single sortable item.
 */
export function movePages(
  pages: readonly OrganizerPage[],
  moving: ReadonlySet<string>,
  activeKey: string,
  overKey: string,
): OrganizerPage[] {
  if (activeKey === overKey || moving.has(overKey)) return [...pages];
  const from = pages.findIndex((p) => p.key === activeKey);
  const to = pages.findIndex((p) => p.key === overKey);
  if (from === -1 || to === -1) return [...pages];
  const block = pages.filter((p) => moving.has(p.key));
  const rest = pages.filter((p) => !moving.has(p.key));
  const anchor = rest.findIndex((p) => p.key === overKey);
  const at = from < to ? anchor + 1 : anchor;
  return [...rest.slice(0, at), ...block, ...rest.slice(at)];
}

/** Keys from `anchor` to `key` inclusive (shift-click range). */
export function rangeKeys(pages: readonly OrganizerPage[], anchor: string, key: string): string[] {
  const a = pages.findIndex((p) => p.key === anchor);
  const b = pages.findIndex((p) => p.key === key);
  if (a === -1 || b === -1) return [key];
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return pages.slice(lo, hi + 1).map((p) => p.key);
}

export function toSpecs(pages: readonly OrganizerPage[]): PageSpec[] {
  return pages.map(({ documentId, pageIndex, rotate }) => ({ documentId, pageIndex, rotate }));
}

/** True if saving would produce exactly the given document again. */
export function isUnchanged(pages: readonly OrganizerPage[], docs: readonly Source[]): boolean {
  const [only] = docs;
  return (
    docs.length === 1 &&
    pages.length === only?.pageCount &&
    pages.every((p, i) => p.documentId === only.id && p.pageIndex === i && p.rotate === 0)
  );
}

/** Suggested name for the result. */
export function defaultName(docs: readonly Pick<Document, "displayName">[], replace: boolean): string {
  const first = docs[0]?.displayName ?? t("organizer.untitled");
  if (replace && docs.length === 1) return first;
  return t(docs.length > 1 ? "organizer.mergedName" : "organizer.editedName", { name: first });
}
