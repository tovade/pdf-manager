import { useMemo } from "react";

import type { Document } from "@/lib/api";
import { useDocuments } from "@/lib/queries";
import { useUi, type LibraryView } from "@/stores/ui";

const COMBINING_MARKS = /\p{M}/gu;
const docKeyCache = new WeakMap<Document, { name: string; key: string }>();

function isAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) >= 128) return false;
  }
  return true;
}

/** Case- and accent-insensitive form used for search. */
export function searchKey(s: string): string {
  return isAscii(s) ? s.toLowerCase() : s.normalize("NFKD").replace(COMBINING_MARKS, "").toLowerCase();
}

function docSearchKey(doc: Document): string {
  const cached = docKeyCache.get(doc);
  if (cached?.name === doc.displayName) return cached.key;
  const key = searchKey(doc.displayName);
  docKeyCache.set(doc, { name: doc.displayName, key });
  return key;
}

export function filterDocuments(docs: readonly Document[], view: LibraryView, search: string): Document[] {
  const terms = searchKey(search).split(/\s+/).filter(Boolean);
  return docs.filter((d) => {
    if (view.kind === "uncategorized" && d.categoryId !== null) return false;
    if (view.kind === "category" && d.categoryId !== view.id) return false;
    if (!terms.length) return true;
    const key = docSearchKey(d);
    return terms.every((t) => key.includes(t));
  });
}

/** Documents in the current view, filtered by the search box, in display order. */
export function useVisibleDocuments() {
  const query = useDocuments();
  const view = useUi((s) => s.view);
  const search = useUi((s) => s.search);
  const visible = useMemo(() => filterDocuments(query.data ?? [], view, search), [query.data, view, search]);
  const order = useMemo(() => visible.map((d) => d.id), [visible]);
  return { ...query, visible, order };
}
