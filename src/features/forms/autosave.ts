/**
 * Debounced saving of form values, like annotation autosave: module-level so a save still
 * completes after its tab closes. `flushAll()` in the annotation autosave also flushes these
 * (window blur, before closing, before export/backup).
 */
import { commands, type FormValue } from "@/lib/api";
import { canvasMeasure, ensureTextFont } from "@/features/annotations/text-layout";

import { toSaved } from "./drawing";
import { useFormStore, type FieldChange } from "./store";

const DEBOUNCE_MS = 600;
const RETRY_MS = 5_000;

const timers = new Map<string, number>();
const inFlight = new Map<string, Promise<void>>();

export function scheduleFormSave(docId: string, delay = DEBOUNCE_MS): void {
  window.clearTimeout(timers.get(docId));
  timers.set(
    docId,
    window.setTimeout(() => void saveFormsNow(docId), delay),
  );
}

/**
 * Sets a field's value (and recomputes calculated fields) and schedules a save. Changes
 * with the same `session` (one focus of a text field) undo as one step.
 */
export function setFieldValue(docId: string, fieldName: string, value: FormValue, session?: string): void {
  changeFields(docId, [{ fieldName, value }], session);
}

/** Applies several field changes as one undo step (e.g. resetting a form). */
export function changeFields(docId: string, changes: readonly FieldChange[], session?: string): void {
  useFormStore.getState().change(docId, changes, session ?? null);
  scheduleFormSave(docId);
}

export function undoForms(docId: string): void {
  useFormStore.getState().undo(docId);
  scheduleFormSave(docId);
}

export function redoForms(docId: string): void {
  useFormStore.getState().redo(docId);
  scheduleFormSave(docId);
}

export async function saveFormsNow(docId: string): Promise<void> {
  window.clearTimeout(timers.get(docId));
  timers.delete(docId);
  while (inFlight.has(docId)) await inFlight.get(docId);
  const doc = useFormStore.getState().docs[docId];
  if (!doc || doc.revision === doc.savedRevision) return;
  const revision = doc.revision;
  const store = useFormStore.getState();
  store.setStatus(docId, "saving");
  const task = (async () => {
    // Drawings are laid out with the annotation font, so it must be loaded to measure.
    await ensureTextFont();
    const values = Object.entries(doc.values).flatMap(([name, value]) => {
      const field = doc.fieldsByName.get(name);
      return field ? [{ ...toSaved(field, value, canvasMeasure), display: doc.display[name] ?? null }] : [];
    });
    await commands.saveFormValues(docId, values);
  })()
    .then(() => useFormStore.getState().markSaved(docId, revision))
    .catch(() => {
      useFormStore.getState().setStatus(docId, "error");
      scheduleFormSave(docId, RETRY_MS);
    })
    .finally(() => inFlight.delete(docId));
  inFlight.set(docId, task);
  await task;
}

export async function flushForms(): Promise<void> {
  const ids = Object.entries(useFormStore.getState().docs)
    .filter(([, d]) => d && d.revision !== d.savedRevision)
    .map(([id]) => id);
  await Promise.all([...new Set([...ids, ...inFlight.keys()])].map((id) => saveFormsNow(id)));
}

/** Drops pending saves and in-memory values (the documents were deleted). */
export function cancelFormSaves(docIds: readonly string[]): void {
  for (const id of docIds) {
    window.clearTimeout(timers.get(id));
    timers.delete(id);
  }
  useFormStore.getState().forget(docIds);
}
