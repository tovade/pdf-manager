import { useEffect } from "react";
import { create } from "zustand";

import { isMac } from "@/stores/selection";

interface ShortcutsDialogState {
  open: boolean;
  setOpen: (open: boolean) => void;
}

export const useShortcutsDialog = create<ShortcutsDialogState>()((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

export const openShortcuts = () => useShortcutsDialog.getState().setOpen(true);

function isEditable(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && (el.isContentEditable || !!el.closest("input, textarea, select"));
}

/** "?" (outside text fields), F1 or ⌘/Ctrl+/ opens the cheat sheet. Mount once. */
export function useShortcutsHotkey(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const hotkey =
        e.key === "F1" ||
        (mod && e.key === "/") ||
        (e.key === "?" && !mod && !e.altKey && !isEditable(e.target));
      if (!hotkey) return;
      // Don't stack it on top of another dialog or menu.
      if (
        !useShortcutsDialog.getState().open &&
        document.querySelector("[role=dialog], [role=alertdialog], [role=menu]")
      )
        return;
      e.preventDefault();
      openShortcuts();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
