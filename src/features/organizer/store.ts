import { create } from "zustand";

interface OrganizerStore {
  /** Documents the organizer was opened with (in order), or null when closed. */
  docIds: string[] | null;
  open: (docIds: readonly string[]) => void;
  close: () => void;
}

export const useOrganizer = create<OrganizerStore>()((set) => ({
  docIds: null,
  open: (docIds) => {
    if (docIds.length) set({ docIds: [...docIds] });
  },
  close: () => set({ docIds: null }),
}));

/** Opens the page organizer for one document (reorder/rotate/delete) or several (merge). */
export function openOrganizer(docIds: readonly string[]): void {
  useOrganizer.getState().open(docIds);
}
