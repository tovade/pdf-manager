/**
 * Edit notifications for the per-document undo timeline (see `timeline.ts`). The
 * annotation and form stores emit here when a new edit is recorded, without depending on
 * the timeline itself (which depends on them).
 */
export type EditSource = "annotations" | "forms";

type Listener = (docId: string, source: EditSource) => void;

const listeners = new Set<Listener>();

export function onEdit(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emitEdit(docId: string, source: EditSource): void {
  for (const listener of listeners) listener(docId, source);
}
