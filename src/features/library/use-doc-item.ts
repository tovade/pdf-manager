import { useDraggable } from "@dnd-kit/core";
import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";

import type { Document } from "@/lib/api";
import { queryClientDocs } from "@/lib/query-client";
import { useLibraryActions } from "@/stores/library-actions";
import { modifiersOf, useSelection } from "@/stores/selection";

import { docDragId, type DragData } from "./dnd-types";
import { openDocuments } from "./open";

/** Shared behaviour for a document in the grid or list: selection + drag source. */
export function useDocItem(doc: Document, order: readonly string[]) {
  const selected = useSelection((s) => s.selected.has(doc.id));
  const click = useSelection((s) => s.click);
  // Roving tabindex: the anchor (or the first item) is the single tab stop of the listbox.
  const isTabStop = useSelection(
    (s) => (s.anchor !== null && order.includes(s.anchor) ? s.anchor : order[0]) === doc.id,
  );
  const renaming = useLibraryActions((s) => s.renamingId === doc.id);
  const startRename = useLibraryActions((s) => s.startRename);
  const data: DragData = { type: "doc", docId: doc.id, order };
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: docDragId(doc.id),
    data,
    disabled: renaming,
  });

  const onClick = (e: MouseEvent) => {
    click(doc.id, order, modifiersOf(e));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === " ") {
      e.preventDefault();
      click(doc.id, order, { toggle: true, range: e.shiftKey });
    } else if (e.key === "Enter") {
      e.preventDefault();
      openSelection(doc, order);
    }
  };

  return {
    selected,
    isDragging,
    renaming,
    /** Double-clicking the name starts an inline rename. */
    nameProps: {
      onDoubleClick: (e: MouseEvent) => {
        e.stopPropagation();
        click(doc.id, order, { toggle: false, range: false });
        startRename(doc.id);
      },
    },
    itemProps: {
      ref: setNodeRef,
      "data-doc-id": doc.id,
      role: "option" as const,
      "aria-selected": selected,
      tabIndex: isTabStop ? 0 : -1,
      onClick,
      onKeyDown,
      onDoubleClick: () => openDocuments([doc]),
      // Pointer only: keyboard moves go through "Move to…" in the context menu.
      onPointerDown: listeners?.onPointerDown as ((e: React.PointerEvent) => void) | undefined,
    },
  };
}

/** Enter opens every selected document (or just this one if it isn't selected). */
function openSelection(doc: Document, order: readonly string[]): void {
  const { selected } = useSelection.getState();
  if (!selected.has(doc.id) || selected.size === 1) {
    openDocuments([doc]);
    return;
  }
  const ids = order.filter((id) => selected.has(id));
  const all = queryClientDocs();
  openDocuments(ids.flatMap((id) => all.get(id) ?? []));
}

/** Clicking empty space in the grid/list clears the selection. */
export function clearSelectionOnBackground(e: PointerEvent) {
  if (e.button === 0 && !(e.target as HTMLElement).closest("[data-doc-id]")) {
    useSelection.getState().clear();
  }
}
