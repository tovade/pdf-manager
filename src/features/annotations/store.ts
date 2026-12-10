import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { emitEdit } from "@/features/history/events";
import type { Annotation } from "@/lib/api";

import * as history from "./history";
import type { Command, DocAnnotations } from "./history";

export type SaveStatus = "saved" | "pending" | "saving" | "error";

interface DocEntry extends DocAnnotations {
  status: SaveStatus;
}

interface AnnotationStore {
  docs: Record<string, DocEntry | undefined>;
  /** Initializes a document from the backend (no-op if it's already loaded this session). */
  load: (docId: string, items: readonly Annotation[]) => void;
  commit: (docId: string, command: Command) => void;
  undo: (docId: string) => void;
  redo: (docId: string) => void;
  /** Drops the redo stack (a newer edit happened elsewhere, e.g. in a form field). */
  clearRedo: (docId: string) => void;
  setStatus: (docId: string, status: SaveStatus) => void;
  markSaved: (docId: string, snapshot: ReadonlyMap<string, Annotation | null>) => void;
  /** Drops a document's annotations from memory (after it's deleted from the library). */
  forget: (docIds: readonly string[]) => void;
}

function update(
  set: (fn: (s: AnnotationStore) => Partial<AnnotationStore>) => void,
  docId: string,
  fn: (doc: DocEntry) => DocEntry,
) {
  set((s) => {
    const doc = s.docs[docId];
    if (!doc) return {};
    const next = fn(doc);
    return next === doc ? {} : { docs: { ...s.docs, [docId]: next } };
  });
}

const edited = (doc: DocEntry, next: DocAnnotations): DocEntry =>
  next === doc ? doc : { ...next, status: next.dirty.size ? "pending" : doc.status };

export const useAnnotationStore = create<AnnotationStore>()((set, get) => ({
  docs: {},
  load: (docId, items) =>
    set((s) =>
      s.docs[docId] ? {} : { docs: { ...s.docs, [docId]: { ...history.emptyDoc(items), status: "saved" } } },
    ),
  commit: (docId, command) => {
    const before = get().docs[docId];
    update(set, docId, (d) => edited(d, history.commit(d, command)));
    if (get().docs[docId] !== before) emitEdit(docId, "annotations");
  },
  undo: (docId) => update(set, docId, (d) => edited(d, history.undo(d))),
  redo: (docId) => update(set, docId, (d) => edited(d, history.redo(d))),
  clearRedo: (docId) => update(set, docId, (d) => (d.redo.length ? { ...d, redo: [] } : d)),
  setStatus: (docId, status) => update(set, docId, (d) => (d.status === status ? d : { ...d, status })),
  markSaved: (docId, snapshot) =>
    update(set, docId, (d) => {
      const next = history.markSaved(d, snapshot);
      return { ...next, status: next.dirty.size ? "pending" : "saved" };
    }),
  forget: (docIds) =>
    set((s) => {
      if (!docIds.some((id) => id in s.docs)) return s;
      const drop = new Set(docIds);
      return { docs: Object.fromEntries(Object.entries(s.docs).filter(([id]) => !drop.has(id))) };
    }),
}));

// ---- tools ----------------------------------------------------------------------------

export type Tool =
  "select" | "pen" | "highlighter" | "text" | "note" | "rect" | "ellipse" | "line" | "arrow" | "eraser";

export const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  p: "pen",
  h: "highlighter",
  t: "text",
  n: "note",
  r: "rect",
  o: "ellipse",
  l: "line",
  a: "arrow",
  e: "eraser",
};

export const PEN_COLORS = [
  "#111827",
  "#dc2626",
  "#2563eb",
  "#16a34a",
  "#9333ea",
  "#ea580c",
  "#ffffff",
] as const;
export const HIGHLIGHTER_COLORS = ["#facc15", "#4ade80", "#38bdf8", "#f472b6", "#fb923c"] as const;
export const NOTE_COLORS = HIGHLIGHTER_COLORS;

export interface ToolSettings {
  tool: Tool;
  penColor: string;
  penWidth: number;
  highlighterColor: string;
  highlighterWidth: number;
  shapeColor: string;
  shapeWidth: number;
  shapeFill: boolean;
  textColor: string;
  fontSize: number;
  noteColor: string;
}

interface ToolStore extends ToolSettings {
  set: (patch: Partial<ToolSettings>) => void;
}

export const useToolStore = create<ToolStore>()(
  persist(
    (set) => ({
      tool: "select",
      penColor: "#dc2626",
      penWidth: 2.5,
      highlighterColor: "#facc15",
      highlighterWidth: 14,
      shapeColor: "#2563eb",
      shapeWidth: 2,
      shapeFill: false,
      textColor: "#111827",
      fontSize: 14,
      noteColor: "#facc15",
      set: (patch) => set(patch),
    }),
    {
      name: "pdfshelf.tools",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      // Always start with the select tool.
      partialize: ({ tool: _tool, set: _set, ...rest }) => rest,
    },
  ),
);

// ---- selection / editing ----------------------------------------------------------------

/**
 * Stable empty selection. Selectors must return this (not a fresh `[]`), otherwise zustand
 * sees a new snapshot on every render and React loops ("getSnapshot should be cached").
 */
export const NO_SELECTION: readonly string[] = Object.freeze([]);

interface AnnotationUi {
  docId: string | null;
  selected: readonly string[];
  /** Text box or note currently in edit mode. */
  editing: string | null;
  select: (docId: string, ids: readonly string[]) => void;
  setEditing: (docId: string, id: string | null) => void;
  clear: () => void;
}

export const useAnnotationUi = create<AnnotationUi>()((set) => ({
  docId: null,
  selected: NO_SELECTION,
  editing: null,
  select: (docId, selected) =>
    set({ docId, selected: selected.length ? selected : NO_SELECTION, editing: null }),
  setEditing: (docId, editing) => set({ docId, editing, selected: editing ? [editing] : NO_SELECTION }),
  clear: () =>
    set((s) =>
      s.selected.length === 0 && s.editing === null ? s : { selected: NO_SELECTION, editing: null },
    ),
}));
