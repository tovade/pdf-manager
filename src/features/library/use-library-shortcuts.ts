import { useEffect, useRef, type RefObject } from "react";

import { renameSelection, useLibraryActions } from "@/stores/library-actions";
import { isMac, useSelection } from "@/stores/selection";
import { LIBRARY_TAB, useUi } from "@/stores/ui";

function isEditable(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && (el.isContentEditable || !!el.closest("input, textarea, select"));
}

function overlayOpen(): boolean {
  return !!document.querySelector("[role=dialog], [role=alertdialog], [role=menu]");
}

/** Library-wide shortcuts: ⌘/Ctrl+F search, ⌘/Ctrl+A select all, F2 rename, Del delete, Esc clear. */
export function useLibraryShortcuts(
  order: readonly string[],
  searchRef: RefObject<HTMLInputElement | null>,
): void {
  const orderRef = useRef(order);
  useEffect(() => {
    orderRef.current = order;
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || useUi.getState().activeTab !== LIBRARY_TAB) return;
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const key = e.key.toLowerCase();

      if (mod && key === "f") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (isEditable(e.target) || overlayOpen() || useLibraryActions.getState().renamingId) return;

      const sel = useSelection.getState();
      if (mod && key === "a") {
        e.preventDefault();
        sel.set(orderRef.current, orderRef.current[0] ?? null);
      } else if (e.key === "F2" && sel.selected.size) {
        const selectedInOrder = orderRef.current.filter((id) => sel.selected.has(id));
        if (selectedInOrder.length) {
          e.preventDefault();
          renameSelection(selectedInOrder);
        }
      } else if ((e.key === "Delete" || (isMac && mod && e.key === "Backspace")) && sel.selected.size) {
        const selectedInOrder = orderRef.current.filter((id) => sel.selected.has(id));
        if (selectedInOrder.length) {
          e.preventDefault();
          useLibraryActions.getState().openDialog({ kind: "delete", ids: selectedInOrder });
        }
      } else if (e.key === "Escape" && sel.selected.size) {
        sel.clear();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [searchRef]);
}
