import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type LibraryView = { kind: "all" } | { kind: "uncategorized" } | { kind: "category"; id: string };
export type ViewMode = "grid" | "list";

export const SIDEBAR_MIN = 180;
export const SIDEBAR_MAX = 420;
export const SIDEBAR_DEFAULT = 240;

interface UiState {
  view: LibraryView;
  viewMode: ViewMode;
  search: string;
  sidebarWidth: number;
  /** False = sidebar collapsed to icons. */
  sidebarOpen: boolean;
  /** Open viewer tabs (document ids), in tab order. */
  openDocs: string[];
  /** "library" or a document id. */
  activeTab: string;

  setView: (view: LibraryView) => void;
  setViewMode: (mode: ViewMode) => void;
  setSearch: (search: string) => void;
  setSidebarWidth: (width: number) => void;
  setSidebarOpen: (open: boolean) => void;
  openDocument: (id: string) => void;
  closeDocument: (id: string) => void;
  closeDocuments: (ids: readonly string[]) => void;
  setActiveTab: (tab: string) => void;
}

export const LIBRARY_TAB = "library";

/** DOM ids linking a tab (in the tab strip) and its panel. */
export const tabId = (id: string) => `tab-${id}`;
export const tabPanelId = (id: string) => `tabpanel-${id}`;

export function clampSidebar(width: number): number {
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width)));
}

/** Persisted to localStorage (per-device preferences only; library data lives in SQLite). */
export const useUi = create<UiState>()(
  persist(
    (set) => ({
      view: { kind: "all" },
      viewMode: "grid",
      search: "",
      sidebarWidth: SIDEBAR_DEFAULT,
      sidebarOpen: true,
      openDocs: [],
      activeTab: LIBRARY_TAB,

      setView: (view) => set({ view, activeTab: LIBRARY_TAB }),
      setViewMode: (viewMode) => set({ viewMode }),
      setSearch: (search) => set({ search }),
      setSidebarWidth: (width) =>
        set((s) => {
          const next = clampSidebar(width);
          return next === s.sidebarWidth ? s : { sidebarWidth: next };
        }),
      setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
      openDocument: (id) =>
        set((s) => ({
          openDocs: s.openDocs.includes(id) ? s.openDocs : [...s.openDocs, id],
          activeTab: id,
        })),
      closeDocument: (id) =>
        set((s) => {
          const idx = s.openDocs.indexOf(id);
          if (idx === -1 && s.activeTab !== id) return s;
          const openDocs = s.openDocs.filter((d) => d !== id);
          let activeTab = s.activeTab;
          if (activeTab === id) {
            activeTab = openDocs[Math.min(idx, openDocs.length - 1)] ?? LIBRARY_TAB;
          }
          return { openDocs, activeTab };
        }),
      closeDocuments: (ids) =>
        set((s) => {
          const drop = new Set(ids);
          if (!s.openDocs.some((d) => drop.has(d)) && !drop.has(s.activeTab)) return s;
          const openDocs = s.openDocs.filter((d) => !drop.has(d));
          const activeTab = openDocs.includes(s.activeTab) ? s.activeTab : LIBRARY_TAB;
          return { openDocs, activeTab };
        }),
      setActiveTab: (activeTab) => set({ activeTab }),
    }),
    {
      name: "pdfshelf.ui",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        viewMode: s.viewMode,
        sidebarWidth: s.sidebarWidth,
        sidebarOpen: s.sidebarOpen,
        view: s.view,
      }),
    },
  ),
);
