import type { PDFDocumentProxy } from "pdfjs-dist";
import { create } from "zustand";

import { findInPage, hasText, matchRanges, matchTop, queryPattern, type RunRange } from "./search";
import { pageText } from "./text-content";

/** One search hit: its page, the text runs it covers, and where it is (for scrolling). */
export interface SearchHit {
  pageIndex: number;
  ranges: RunRange[];
  /** User-space point near the hit's top-left, if known. */
  at: { left: number; top: number } | null;
}

export interface DocSearch {
  open: boolean;
  query: string;
  hits: SearchHit[];
  /** Index into `hits` of the current hit (-1 = none yet). */
  current: number;
  /** Pages searched so far (the search runs page by page). */
  searched: number;
  total: number;
  /** Searched pages that have no text at all (scans that haven't been through OCR). */
  pagesWithoutText: number;
  /** Bumped when the hits of the current search change, for re-highlighting. */
  revision: number;
}

const EMPTY: DocSearch = {
  open: false,
  query: "",
  hits: [],
  current: -1,
  searched: 0,
  total: 0,
  pagesWithoutText: 0,
  revision: 0,
};

interface SearchStore {
  docs: Record<string, DocSearch>;
  patch: (docId: string, patch: Partial<DocSearch>) => void;
}

export const useSearchStore = create<SearchStore>()((set) => ({
  docs: {},
  patch: (docId, patch) =>
    set((s) => ({ docs: { ...s.docs, [docId]: { ...(s.docs[docId] ?? EMPTY), ...patch } } })),
}));

export const docSearch = (docId: string): DocSearch => useSearchStore.getState().docs[docId] ?? EMPTY;
export const useDocSearch = (docId: string): DocSearch => useSearchStore((s) => s.docs[docId] ?? EMPTY);

/** Running searches by document, so a new query (or closing) stops the old one. */
const runs = new Map<string, { cancelled: boolean }>();

function stop(docId: string) {
  const run = runs.get(docId);
  if (run) run.cancelled = true;
  runs.delete(docId);
}

/** How many pages to search before showing what's been found so far. */
const BATCH = 8;

/**
 * Searches the whole document for `query`, page by page, starting the hit counter at the
 * first hit on or after `fromPage`. Results appear as they're found.
 */
export async function runSearch(docId: string, pdf: PDFDocumentProxy, query: string, fromPage: number) {
  stop(docId);
  const { patch } = useSearchStore.getState();
  const pattern = queryPattern(query);
  const total = pdf.numPages;
  const base = { query, hits: [], current: -1, searched: 0, total, pagesWithoutText: 0 };
  patch(docId, { ...base, revision: docSearch(docId).revision + 1 });
  if (!pattern) return;
  const run = { cancelled: false };
  runs.set(docId, run);

  const hits: SearchHit[] = [];
  let withoutText = 0;
  for (let index = 0; index < total; index++) {
    let found: SearchHit[] = [];
    try {
      const { page } = await pageText(pdf, index);
      if (run.cancelled) return;
      if (!hasText(page)) withoutText++;
      found = findInPage(page, pattern).map((m) => {
        const ranges = matchRanges(page, m);
        return { pageIndex: index, ranges, at: matchTop(page, ranges) };
      });
    } catch (error) {
      if (run.cancelled) return;
      console.warn("Couldn't read the text of page", index + 1, error);
    }
    hits.push(...found);
    const last = index === total - 1;
    if (found.length || last || index % BATCH === BATCH - 1) {
      const prev = docSearch(docId);
      // Jump to the first hit at or after where the reader is, once one exists.
      const current = prev.current >= 0 ? prev.current : hits.findIndex((h) => h.pageIndex >= fromPage);
      patch(docId, {
        hits: [...hits],
        current: current >= 0 ? current : last && hits.length ? 0 : -1,
        searched: index + 1,
        pagesWithoutText: withoutText,
        revision: prev.revision + 1,
      });
    }
  }
  runs.delete(docId);
}

export function openSearch(docId: string, query?: string) {
  useSearchStore.getState().patch(docId, query === undefined ? { open: true } : { open: true, query });
}

export function closeSearch(docId: string) {
  stop(docId);
  const prev = docSearch(docId);
  useSearchStore.getState().patch(docId, { ...EMPTY, query: prev.query, revision: prev.revision + 1 });
}

/** Moves to the next (+1) or previous (-1) hit, wrapping around. */
export function stepHit(docId: string, delta: 1 | -1): SearchHit | null {
  const s = docSearch(docId);
  if (!s.hits.length) return null;
  const n = s.hits.length;
  const current = s.current < 0 ? (delta > 0 ? 0 : n - 1) : (s.current + delta + n) % n;
  useSearchStore.getState().patch(docId, { current });
  return s.hits[current] ?? null;
}
