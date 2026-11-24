import { useEffect, useRef } from "react";

import type { PageInfo } from "@/features/viewer/pdf";
import { redoDoc, undoDoc } from "@/features/history/timeline";
import { isMac } from "@/stores/selection";

import { displayDeltaToUser, translate } from "./shapes";
import { TOOL_KEYS, useAnnotationStore, useAnnotationUi, useToolStore } from "./store";

function isEditable(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && (el.isContentEditable || !!el.closest("input, textarea, select"));
}

/**
 * Annotation shortcuts for the active viewer: tool keys (V P H T N R O L A E), Esc, Delete,
 * ⌘/Ctrl+Z undo, ⇧⌘Z / Ctrl+Y redo, arrow keys nudge the selection (Shift = 10 pt).
 */
export function useAnnotationShortcuts(docId: string, active: boolean, pages: readonly PageInfo[]): void {
  const pagesRef = useRef(pages);
  useEffect(() => {
    pagesRef.current = pages;
  });

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isEditable(e.target)) return;
      if (document.querySelector("[role=dialog], [role=alertdialog], [role=menu]")) return;
      const store = useAnnotationStore.getState();
      const ui = useAnnotationUi.getState();
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const key = e.key.toLowerCase();
      const selected = ui.docId === docId ? ui.selected : [];

      if (mod && key === "z") {
        e.preventDefault();
        // Undo/redo cover annotations and form values in one timeline.
        if (e.shiftKey) redoDoc(docId);
        else undoDoc(docId);
        ui.clear();
        return;
      }
      if (mod && key === "y" && !isMac) {
        e.preventDefault();
        redoDoc(docId);
        ui.clear();
        return;
      }
      if (mod || e.altKey) return;

      const tool = TOOL_KEYS[key];
      if (tool && !e.shiftKey) {
        e.preventDefault();
        useToolStore.getState().set({ tool });
        return;
      }
      if (e.key === "Escape") {
        if (selected.length) ui.clear();
        else useToolStore.getState().set({ tool: "select" });
        return;
      }
      const items = store.docs[docId]?.items ?? {};
      const targets = selected.flatMap((id) => (items[id] ? [items[id]] : []));
      if (!targets.length) return;

      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        store.commit(
          docId,
          targets.map((a) => ({ id: a.id, before: a, after: null })),
        );
        ui.clear();
        return;
      }
      const step = e.shiftKey ? 10 : 1;
      const delta = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      }[e.key] as [number, number] | undefined;
      if (delta) {
        e.preventDefault();
        store.commit(
          docId,
          targets.map((a) => {
            const info = pagesRef.current[a.pageIndex];
            const [dx, dy] = info
              ? displayDeltaToUser({ view: info.view, rotation: info.rotation }, delta)
              : delta;
            return { id: a.id, before: a, after: { ...a, payload: translate(a.payload, dx, dy) } };
          }),
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, docId]);
}
