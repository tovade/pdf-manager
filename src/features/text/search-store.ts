import type { PDFDocumentProxy } from "pdfjs-dist";
import { create } from "zustand";

import { findInPage, hasText, matchRanges, matchTop, queryPattern, type RunRange } from "./search";
import { pageSearchText } from "./text-content";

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
  /** Hit indices grouped by page so text layers only update when their own page's hits change. */
  hitsByPage: ReadonlyMap<number, readonly number[]>;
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

const EMPTY_HITS_BY_PAGE: ReadonlyMap<number, readonly number[]> = new Map();

const EMPTY: DocSearch = {
  open: false,
  query: "",
  hits: [],
  hitsByPage: EMPTY_HITS_BY_PAGE,
  current: -1,
  searched: 0,
  total: 0,
  pagesWithoutText: 0,
  revision: 0,
};

interface SearchStore {
  docs: Record<string, DocSearch>;
  patch: (docId: string, patch: Partial<DocSearch>) => void;
  forget: (docIds: readonly string[]) => void;
}

export const useSearchStore = create<SearchStore>()((set) => ({
  docs: {},
  patch: (docId, patch) =>
    set((s) => ({ docs: { ...s.docs, [docId]: { ...(s.docs[docId] ?? EMPTY), ...patch } } })),
  forget: (docIds) =>
    set((s) => {
      if (!docIds.some((id) => id in s.docs)) return s;
      const drop = new Set(docIds);
      return { docs: Object.fromEntries(Object.entries(s.docs).filter(([id]) => !drop.has(id))) };
    }),
}));

export const docSearch = (docId: string): DocSearch => useSearchStore.getState().docs[docId] ?? EMPTY;
export const useDocSearch = (docId: string): DocSearch => useSearchStore((s) => s.docs[docId] ?? EMPTY);

/** Running searches by document, so a new query (or closing) stops the old one. */
const runs = new Map<string, { cancelled: boolean }>();

export function stopSearch(docId: string) {
  const run = runs.get(docId);
  if (run) run.cancelled = true;
  runs.delete(docId);
}

/** Drops search state and cancels any running search (tab closed or document deleted). */
export function forgetSearch(docIds: readonly string[]) {
  for (const id of docIds) stopSearch(id);
  useSearchStore.getState().forget(docIds);
}

/** How many pages to search before showing progress. */
const BATCH = 12;
/** Minimum interval between progress flushes during fast cached searches (ms). */
const FLUSH_INTERVAL_MS = 50;
/** Time budget before yielding to the event loop during cached searches (ms). */
const YIELD_BUDGET_MS = 16;

/**
 * Searches the whole document for `query`, page by page, starting the hit counter at the
 * first hit on or after `fromPage`. Results appear as they're found.
 */
export async function runSearch(docId: string, pdf: PDFDocumentProxy, query: string, fromPage: number) {
  stopSearch(docId);
  const { patch } = useSearchStore.getState();
  const pattern = queryPattern(query);
  const total = pdf.numPages;
  const base = {
    query,
    hits: [],
    hitsByPage: EMPTY_HITS_BY_PAGE,
    current: -1,
    searched: 0,
    total,
    pagesWithoutText: 0,
  };
  patch(docId, { ...base, revision: docSearch(docId).revision + 1 });
  if (!pattern) return;
  const run = { cancelled: false };
  const isCancelled = () => run.cancelled;
  runs.set(docId, run);

  const hits: SearchHit[] = [];
  const hitsByPage = new Map<number, readonly number[]>();
  let withoutText = 0;
  let firstTargetHit = -1;
  let publishedFirstHit = false;
  let lastFlush = performance.now();
  let lastYield = lastFlush;

  for (let index = 0; index < total; index++) {
    let found: SearchHit[] = [];
    try {
      const page = await pageSearchText(pdf, index);
      if (isCancelled()) return;
      if (!hasText(page)) withoutText++;
      found = findInPage(page, pattern).map((m) => {
        const ranges = matchRanges(page, m);
        return { pageIndex: index, ranges, at: matchTop(page, ranges) };
      });
    } catch (error) {
      if (isCancelled()) return;
      console.warn("Couldn't read the text of page", index + 1, error);
    }
    if (found.length) {
      const startIdx = hits.length;
      const pageIndices: number[] = [];
      for (let k = 0; k < found.length; k++) {
        const h = found[k];
        if (!h) continue;
        const idx = startIdx + k;
        hits.push(h);
        pageIndices.push(idx);
        if (firstTargetHit < 0 && h.pageIndex >= fromPage) firstTargetHit = idx;
      }
      hitsByPage.set(index, pageIndices);
    }
    const last = index === total - 1;
    const now = performance.now();
    const justFoundFirst = !publishedFirstHit && firstTargetHit >= 0;
    const dueForFlush = (index % BATCH === BATCH - 1 && now - lastFlush >= FLUSH_INTERVAL_MS) || last;
    if (justFoundFirst || dueForFlush) {
      if (justFoundFirst) publishedFirstHit = true;
      lastFlush = now;
      const prev = docSearch(docId);
      const current = prev.current >= 0 ? prev.current : firstTargetHit;
      patch(docId, {
        hits: [...hits],
        // Shallow clone of the map preserves per-page array references for already-searched pages.
        hitsByPage: new Map(hitsByPage),
        current: current >= 0 ? current : last && hits.length ? 0 : -1,
        searched: index + 1,
        pagesWithoutText: withoutText,
        revision: prev.revision + 1,
      });
    }
    if (!last && now - lastYield >= YIELD_BUDGET_MS) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      if (isCancelled()) return;
      lastYield = performance.now();
    }
  }
  runs.delete(docId);
}

export function openSearch(docId: string, query?: string) {
  useSearchStore.getState().patch(docId, query === undefined ? { open: true } : { open: true, query });
}

export function closeSearch(docId: string) {
  stopSearch(docId);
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
