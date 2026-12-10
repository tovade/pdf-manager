/**
 * Undo/redo history for one document's annotations (pure reducer, unit-tested).
 * A command is a list of changes; each change records the item before and after
 * (`null` = absent), so undo is just applying the changes in reverse.
 */
import type { Annotation } from "@/lib/api";

export interface Change {
  id: string;
  before: Annotation | null;
  after: Annotation | null;
}
export type Command = readonly Change[];

export interface DocAnnotations {
  items: Readonly<Record<string, Annotation>>;
  /** Annotations grouped by `pageIndex` and pre-sorted by `zIndex`. */
  byPage: Readonly<Record<number, readonly Annotation[]>>;
  undo: readonly Command[];
  redo: readonly Command[];
  /** Ids changed since the last successful save (upsert if present, delete if absent). */
  dirty: ReadonlySet<string>;
}

export const MAX_HISTORY = 200;

function indexByPage(items: readonly Annotation[]): Record<number, readonly Annotation[]> {
  const grouped: Record<number, Annotation[]> = {};
  for (const a of items) {
    (grouped[a.pageIndex] ??= []).push(a);
  }
  for (const list of Object.values(grouped)) {
    list.sort((a, b) => a.zIndex - b.zIndex);
  }
  return grouped;
}

export function emptyDoc(items: readonly Annotation[] = []): DocAnnotations {
  return {
    items: Object.fromEntries(items.map((a) => [a.id, a])),
    byPage: indexByPage(items),
    undo: [],
    redo: [],
    dirty: new Set(),
  };
}

function apply(
  items: Readonly<Record<string, Annotation>>,
  byPage: Readonly<Record<number, readonly Annotation[]>>,
  changes: Command,
  direction: "forward" | "back",
): {
  items: Readonly<Record<string, Annotation>>;
  byPage: Readonly<Record<number, readonly Annotation[]>>;
} {
  const nextItems = new Map(Object.entries(items));
  const touchedPages = new Set<number>();
  const ordered = direction === "forward" ? changes : [...changes].reverse();
  for (const c of ordered) {
    const prev = nextItems.get(c.id);
    if (prev) touchedPages.add(prev.pageIndex);
    const value = direction === "forward" ? c.after : c.before;
    if (value) {
      nextItems.set(c.id, value);
      touchedPages.add(value.pageIndex);
    } else {
      nextItems.delete(c.id);
    }
  }
  const itemsObj = Object.fromEntries(nextItems);
  if (!touchedPages.size) return { items: itemsObj, byPage };
  const nextByPage = new Map<number, readonly Annotation[]>(
    Object.entries(byPage).map(([k, v]) => [Number(k), v]),
  );
  for (const p of touchedPages) {
    const pageList: Annotation[] = [];
    for (const a of nextItems.values()) {
      if (a.pageIndex === p) pageList.push(a);
    }
    if (pageList.length) {
      pageList.sort((a, b) => a.zIndex - b.zIndex);
      nextByPage.set(p, pageList);
    } else {
      nextByPage.delete(p);
    }
  }
  return { items: itemsObj, byPage: Object.fromEntries(nextByPage) };
}

function withDirty(dirty: ReadonlySet<string>, changes: Command): Set<string> {
  const next = new Set(dirty);
  for (const c of changes) next.add(c.id);
  return next;
}

/** Applies a new command and records it for undo (clears redo). No-op changes are dropped. */
export function commit(doc: DocAnnotations, command: Command): DocAnnotations {
  const changes = command.filter((c) => c.before !== c.after);
  if (!changes.length) return doc;
  const { items, byPage } = apply(doc.items, doc.byPage, changes, "forward");
  return {
    items,
    byPage,
    undo: [...doc.undo, changes].slice(-MAX_HISTORY),
    redo: [],
    dirty: withDirty(doc.dirty, changes),
  };
}

export function undo(doc: DocAnnotations): DocAnnotations {
  const last = doc.undo[doc.undo.length - 1];
  if (!last) return doc;
  const { items, byPage } = apply(doc.items, doc.byPage, last, "back");
  return {
    items,
    byPage,
    undo: doc.undo.slice(0, -1),
    redo: [...doc.redo, last],
    dirty: withDirty(doc.dirty, last),
  };
}

export function redo(doc: DocAnnotations): DocAnnotations {
  const next = doc.redo[doc.redo.length - 1];
  if (!next) return doc;
  const { items, byPage } = apply(doc.items, doc.byPage, next, "forward");
  return {
    items,
    byPage,
    undo: [...doc.undo, next],
    redo: doc.redo.slice(0, -1),
    dirty: withDirty(doc.dirty, next),
  };
}

/** What a save should send: current items for dirty ids, and ids that no longer exist. */
export function pendingSave(doc: DocAnnotations): {
  upserts: Annotation[];
  deletes: string[];
  snapshot: Map<string, Annotation | null>;
} {
  const upserts: Annotation[] = [];
  const deletes: string[] = [];
  const snapshot = new Map<string, Annotation | null>();
  for (const id of doc.dirty) {
    const item = doc.items[id];
    snapshot.set(id, item ?? null);
    if (item) upserts.push(item);
    else deletes.push(id);
  }
  return { upserts, deletes, snapshot };
}

/**
 * Clears dirty flags for ids saved from `snapshot`, unless they changed again while the
 * save was in flight (compared by reference: every edit creates a new object).
 */
export function markSaved(
  doc: DocAnnotations,
  snapshot: ReadonlyMap<string, Annotation | null>,
): DocAnnotations {
  const dirty = new Set(doc.dirty);
  for (const [id, saved] of snapshot) {
    if ((doc.items[id] ?? null) === saved) dirty.delete(id);
  }
  return { ...doc, dirty };
}

/** Next z-index for a new annotation on a page. */
export function nextZ(doc: DocAnnotations, pageIndex: number): number {
  const pageItems = doc.byPage[pageIndex];
  const last = pageItems?.[pageItems.length - 1];
  return last ? last.zIndex + 1 : 0;
}
