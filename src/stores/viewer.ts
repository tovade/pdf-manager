import { create } from "zustand";

import type { FitMode } from "@/features/viewer/layout";

export interface DocViewState {
  zoom: number;
  /** When set, zoom follows the viewport size. */
  fit: FitMode;
  /** Current page (0-based). */
  page: number;
  /** Fraction scrolled into the current page, to restore the exact position. */
  fraction: number;
  showThumbnails: boolean;
  /** The annotations panel on the right. */
  showAnnotations: boolean;
}

export const DEFAULT_VIEW: DocViewState = {
  zoom: 1,
  fit: "width",
  page: 0,
  fraction: 0,
  showThumbnails: true,
  showAnnotations: false,
};

interface ViewerStore {
  byDoc: Record<string, DocViewState>;
  update: (docId: string, patch: Partial<DocViewState>) => void;
  forget: (docIds: readonly string[]) => void;
}

/** Per-document viewer state, kept for the session so switching tabs restores position. */
export const useViewerStore = create<ViewerStore>()((set) => ({
  byDoc: {},
  update: (docId, patch) =>
    set((s) => ({ byDoc: { ...s.byDoc, [docId]: { ...(s.byDoc[docId] ?? DEFAULT_VIEW), ...patch } } })),
  forget: (docIds) =>
    set((s) => {
      if (!docIds.some((id) => id in s.byDoc)) return s;
      const drop = new Set(docIds);
      return { byDoc: Object.fromEntries(Object.entries(s.byDoc).filter(([id]) => !drop.has(id))) };
    }),
}));

export function useDocView(docId: string): DocViewState {
  return useViewerStore((s) => s.byDoc[docId] ?? DEFAULT_VIEW);
}
