/**
 * Autosave: edits are debounced and sent to the backend in batches (upserts + deletes).
 * Module-level (not tied to a component) so saves still complete after a tab is closed.
 * Flushed on window blur and before the window closes (form values too, see `flushAll`).
 */
import { useQuery } from "@tanstack/react-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect } from "react";

import { cancelFormSaves, flushForms } from "@/features/forms/autosave";
import { commands } from "@/lib/api";
import { queryKeys } from "@/lib/queries";

import { pendingSave } from "./history";
import { useAnnotationStore } from "./store";

const DEBOUNCE_MS = 600;
const RETRY_MS = [2_000, 5_000, 15_000];

const timers = new Map<string, number>();
const inFlight = new Map<string, Promise<void>>();
const failures = new Map<string, number>();

/** Cancels pending saves (the document was deleted). */
export function cancelSaves(docIds: readonly string[]): void {
  for (const id of docIds) {
    window.clearTimeout(timers.get(id));
    timers.delete(id);
    failures.delete(id);
  }
  cancelFormSaves(docIds);
}

export function scheduleSave(docId: string, delay = DEBOUNCE_MS): void {
  window.clearTimeout(timers.get(docId));
  timers.set(
    docId,
    window.setTimeout(() => void saveNow(docId), delay),
  );
}

/** Saves pending changes for a document now (waits for an in-flight save first). */
export async function saveNow(docId: string): Promise<void> {
  window.clearTimeout(timers.get(docId));
  timers.delete(docId);
  const running = inFlight.get(docId);
  if (running) {
    await running;
    return saveNow(docId);
  }
  const store = useAnnotationStore.getState();
  const doc = store.docs[docId];
  if (!doc?.dirty.size) return;

  const { upserts, deletes, snapshot } = pendingSave(doc);
  store.setStatus(docId, "saving");
  const task = commands
    .saveAnnotations(docId, upserts, deletes)
    .then(() => {
      failures.delete(docId);
      useAnnotationStore.getState().markSaved(docId, snapshot);
    })
    .catch(() => {
      // Keep the changes dirty and retry with backoff; the toolbar shows "Not saved".
      const n = failures.get(docId) ?? 0;
      failures.set(docId, n + 1);
      useAnnotationStore.getState().setStatus(docId, "error");
      scheduleSave(docId, RETRY_MS[Math.min(n, RETRY_MS.length - 1)]);
    })
    .finally(() => inFlight.delete(docId));
  inFlight.set(docId, task);
  return task;
}

export async function flushAll(): Promise<void> {
  const ids = Object.entries(useAnnotationStore.getState().docs)
    .filter(([, d]) => d?.dirty.size)
    .map(([id]) => id);
  await Promise.all([...[...new Set([...ids, ...inFlight.keys()])].map((id) => saveNow(id)), flushForms()]);
}

let started = false;
let closeGuard: (() => Promise<boolean>) | undefined;

/**
 * Sets a check that runs before the window closes, after pending saves are written.
 * Resolving to true keeps the window open (the guard then asks the user).
 */
export function setCloseGuard(guard: () => Promise<boolean>): void {
  closeGuard = guard;
}

/** Subscribes the saver to store changes. Call once at startup. */
export function startAutosave(): void {
  if (started) return;
  started = true;
  useAnnotationStore.subscribe((state, prev) => {
    for (const [id, doc] of Object.entries(state.docs)) {
      if (doc && doc.dirty !== prev.docs[id]?.dirty && doc.dirty.size && doc.status !== "error")
        scheduleSave(id);
    }
  });
  window.addEventListener("blur", () => void flushAll());
  // Before the window closes, write anything pending (the close proceeds afterwards unless
  // the close guard objects).
  void getCurrentWindow().onCloseRequested(async (event) => {
    await flushAll();
    if (closeGuard && (await closeGuard().catch(() => false))) event.preventDefault();
  });
}

/** Loads a document's annotations into the store once per session. */
export function useDocumentAnnotations(docId: string): { loading: boolean; error: unknown } {
  const loaded = useAnnotationStore((s) => s.docs[docId] !== undefined);
  const query = useQuery({
    queryKey: queryKeys.annotations(docId),
    queryFn: () => commands.listAnnotations(docId),
    enabled: !loaded,
  });
  useEffect(() => {
    if (query.data) useAnnotationStore.getState().load(docId, query.data);
  }, [docId, query.data]);
  return { loading: !loaded && query.isPending, error: query.error };
}
