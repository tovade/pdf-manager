/**
 * One undo/redo timeline per document across annotation edits and form values: undo
 * reverts the most recent edit of either kind. Each store keeps its own history; this
 * records which store each step belongs to.
 */
import { create } from "zustand";

import { useAnnotationStore } from "@/features/annotations/store";
import { redoForms, undoForms } from "@/features/forms/autosave";
import { useFormStore } from "@/features/forms/store";

import { onEdit, type EditSource } from "./events";

const MAX_STEPS = 400;

interface Timeline {
  undo: EditSource[];
  redo: EditSource[];
}

interface TimelineStore {
  docs: Record<string, Timeline | undefined>;
}

export const useDocHistory = create<TimelineStore>()(() => ({ docs: {} }));

function setTimeline(docId: string, timeline: Timeline): void {
  useDocHistory.setState((s) => ({ docs: { ...s.docs, [docId]: timeline } }));
}

// A new edit of either kind: record it and drop every redo step (both stores).
onEdit((docId, source) => {
  const t = useDocHistory.getState().docs[docId];
  setTimeline(docId, { undo: [...(t?.undo ?? []), source].slice(-MAX_STEPS), redo: [] });
  if (source === "forms") useAnnotationStore.getState().clearRedo(docId);
  else useFormStore.getState().clearRedo(docId);
});

function stackSize(docId: string, source: EditSource, which: "undo" | "redo"): number {
  const doc =
    source === "annotations"
      ? useAnnotationStore.getState().docs[docId]
      : useFormStore.getState().docs[docId];
  return doc?.[which].length ?? 0;
}

function step(docId: string, which: "undo" | "redo"): void {
  const t = useDocHistory.getState().docs[docId];
  if (!t) return;
  const from = [...t[which]];
  const to = [...t[which === "undo" ? "redo" : "undo"]];
  // Skip steps whose store no longer has them (e.g. beyond a store's history limit).
  while (from.length) {
    const source = from.pop();
    if (!source || stackSize(docId, source, which) === 0) continue;
    if (source === "annotations") {
      const store = useAnnotationStore.getState();
      if (which === "undo") store.undo(docId);
      else store.redo(docId);
    } else if (which === "undo") undoForms(docId);
    else redoForms(docId);
    to.push(source);
    break;
  }
  setTimeline(docId, which === "undo" ? { undo: from, redo: to } : { undo: to, redo: from });
}

export const undoDoc = (docId: string): void => step(docId, "undo");
export const redoDoc = (docId: string): void => step(docId, "redo");

/** Drops per-document undo/redo timelines (after documents are deleted or closed). */
export function forgetHistory(docIds: readonly string[]): void {
  useDocHistory.setState((s) => {
    if (!docIds.some((id) => id in s.docs)) return s;
    const drop = new Set(docIds);
    return { docs: Object.fromEntries(Object.entries(s.docs).filter(([id]) => !drop.has(id))) };
  });
}
