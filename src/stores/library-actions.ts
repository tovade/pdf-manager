import { create } from "zustand";

export type LibraryDialog =
  { kind: "delete"; ids: string[] } | { kind: "batch-rename"; ids: string[] } | null;

interface LibraryActionsState {
  /** Document currently being renamed inline. */
  renamingId: string | null;
  dialog: LibraryDialog;
  startRename: (id: string) => void;
  stopRename: () => void;
  openDialog: (dialog: NonNullable<LibraryDialog>) => void;
  closeDialog: () => void;
}

export const useLibraryActions = create<LibraryActionsState>()((set) => ({
  renamingId: null,
  dialog: null,
  startRename: (renamingId) => set({ renamingId }),
  stopRename: () => set({ renamingId: null }),
  openDialog: (dialog) => set({ dialog, renamingId: null }),
  closeDialog: () => set({ dialog: null }),
}));

/** F2 / "Rename": inline for one document, batch dialog for several. */
export function renameSelection(ids: readonly string[]): void {
  const s = useLibraryActions.getState();
  if (ids.length === 1 && ids[0]) s.startRename(ids[0]);
  else if (ids.length > 1) s.openDialog({ kind: "batch-rename", ids: [...ids] });
}
