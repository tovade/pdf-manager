/**
 * PDFs opened from outside the library ("Open with PDFShelf", command-line arguments, the
 * "Open PDF…" button). They aren't imported: annotations and form values are kept for the
 * session, and the user either saves the PDF to the library (edits included) or exports an
 * edited copy. Closing one with edits asks first; otherwise its edits are discarded.
 */
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect } from "react";
import { toast } from "sonner";
import { create } from "zustand";

import { cancelSaves, flushAll, setCloseGuard } from "@/features/annotations/autosave";
import { useAnnotationStore } from "@/features/annotations/store";
import { forgetHistory } from "@/features/history/timeline";
import { forgetSearch } from "@/features/text/search-store";
import { commands, errorMessage, isAppError, type Document } from "@/lib/api";
import { t } from "@/lib/i18n";
import { invalidateLibrary, queryKeys } from "@/lib/queries";
import { queryClient } from "@/lib/query-client";
import { useUi } from "@/stores/ui";
import { useViewerStore } from "@/stores/viewer";

/** Event the backend emits when another launch hands over PDFs (see `commands/external.rs`). */
const OPEN_FILES_EVENT = "open-files";

type Prompt = { kind: "close"; id: string } | { kind: "quit"; count: number };

interface ExternalPromptState {
  prompt: Prompt | null;
}

/** The "unsaved edits" dialog (rendered by `ExternalDialogs`). */
export const useExternalPrompt = create<ExternalPromptState>()(() => ({ prompt: null }));

const setPrompt = (prompt: Prompt | null) => useExternalPrompt.setState({ prompt });
export const dismissPrompt = () => setPrompt(null);

function externalDocs(): Document[] {
  return queryClient.getQueryData<Document[]>(queryKeys.externalDocuments) ?? [];
}

export function externalDoc(id: string): Document | undefined {
  return externalDocs().find((d) => d.id === id);
}

function setExternalDocs(update: (docs: Document[]) => Document[]): void {
  queryClient.setQueryData<Document[]>(queryKeys.externalDocuments, (old) => update(old ?? []));
}

// ---- opening ------------------------------------------------------------------------

/** Opens PDFs in viewer tabs without adding them to the library. */
export async function openExternalPaths(paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    try {
      const doc = await commands.openExternal(path);
      setExternalDocs((docs) => [...docs.filter((d) => d.id !== doc.id), doc]);
      useUi.getState().openDocument(doc.id);
    } catch (error) {
      const name = path.split(/[\\/]/).pop() ?? path;
      toast.error(t("external.openFailed", { name }), { description: errorMessage(error) });
    }
  }
}

/** "Open PDF…": pick files to view and edit without importing them. */
export async function pickAndOpenExternal(): Promise<void> {
  const picked = await open({
    title: t("external.openTitle"),
    multiple: true,
    directory: false,
    filters: [{ name: t("external.filterName"), extensions: ["pdf"] }],
  });
  if (picked) await openExternalPaths(picked);
}

/** Opens PDFs passed at startup and those handed over by later launches. Mount once. */
export function useExternalOpens(): void {
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void commands.takePendingOpens().then((paths) => {
      if (!disposed && paths.length) void openExternalPaths(paths);
    });
    void listen<string[]>(OPEN_FILES_EVENT, (e) => void openExternalPaths(e.payload)).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}

// ---- edits --------------------------------------------------------------------------

/** Whether an opened PDF has annotations or entered form values (after saving pending ones). */
async function hasEdits(id: string): Promise<boolean> {
  await flushAll();
  const [annotations, values] = await Promise.all([
    commands.listAnnotations(id),
    commands.listFormValues(id),
  ]);
  return annotations.length > 0 || values.length > 0;
}

/** Drops an opened PDF: closes its tab, forgets its edits and removes it from the backend. */
export async function discardExternal(id: string): Promise<void> {
  useUi.getState().closeDocument(id);
  cancelSaves([id]);
  useAnnotationStore.getState().forget([id]);
  forgetHistory([id]);
  forgetSearch([id]);
  useViewerStore.getState().forget([id]);
  queryClient.removeQueries({ queryKey: queryKeys.annotations(id) });
  setExternalDocs((docs) => docs.filter((d) => d.id !== id));
  try {
    await commands.closeExternal(id);
  } catch (error) {
    toast.error(t("external.closeFailed"), { description: errorMessage(error) });
  }
}

/** Closes a viewer tab; an opened PDF with edits asks what to do with them first. */
export async function requestCloseTab(id: string): Promise<void> {
  if (!externalDoc(id)) {
    useUi.getState().closeDocument(id);
    return;
  }
  let edited = true;
  try {
    edited = await hasEdits(id);
  } catch {
    // Can't tell: ask rather than lose edits.
  }
  if (edited) setPrompt({ kind: "close", id });
  else await discardExternal(id);
}

/** Saves an opened PDF to the library with its edits. The tab stays open (same id). */
export async function saveExternalToLibrary(doc: Document): Promise<boolean> {
  await flushAll();
  const toastId = toast.loading(t("external.saving"));
  try {
    const saved = await commands.saveExternalToLibrary(doc.id, null);
    // Move it between the lists in one step so the open tab never sees it missing.
    queryClient.setQueryData<Document[]>(queryKeys.documents, (old) =>
      old ? [...old.filter((d) => d.id !== saved.id), saved] : old,
    );
    setExternalDocs((docs) => docs.filter((d) => d.id !== saved.id));
    await invalidateLibrary(queryClient);
    toast.success(t("external.saved", { name: saved.displayName }), { id: toastId });
    return true;
  } catch (error) {
    if (isAppError(error) && error.kind === "alreadyInLibrary") {
      const existingId = error.message;
      toast.info(t("external.alreadyInLibrary"), {
        id: toastId,
        description: t("external.alreadyInLibraryDescription"),
        action: {
          label: t("external.openLibraryCopy"),
          onClick: () => useUi.getState().openDocument(existingId),
        },
      });
    } else {
      toast.error(t("external.saveFailed"), { id: toastId, description: errorMessage(error) });
    }
    return false;
  }
}

// ---- quitting -----------------------------------------------------------------------

/**
 * Called before the window closes (after pending saves are written). Returns true to keep
 * the window open because opened PDFs have edits the user hasn't saved or exported.
 */
export async function shouldBlockQuit(): Promise<boolean> {
  const open = new Set(useUi.getState().openDocs);
  const ids = externalDocs()
    .map((d) => d.id)
    .filter((id) => open.has(id));
  if (!ids.length) return false;
  const edited = await Promise.all(ids.map((id) => hasEdits(id).catch(() => true)));
  const count = edited.filter(Boolean).length;
  if (!count) return false;
  setPrompt({ kind: "quit", count });
  return true;
}

setCloseGuard(shouldBlockQuit);
