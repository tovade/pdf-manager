import { Channel } from "@tauri-apps/api/core";
import { toast } from "sonner";

import { flushAll } from "@/features/annotations/autosave";
import { commands, errorMessage, isAppError, type Document, type OcrProgress } from "@/lib/api";
import { pluralize } from "@/lib/format";
import { invalidateLibrary } from "@/lib/queries";
import { queryClient } from "@/lib/query-client";
import { useUi } from "@/stores/ui";

const cancel = { label: "Cancel", onClick: () => void commands.cancelOcr() };

/**
 * Recognizes the text of a scanned PDF and adds a searchable copy ("Name (OCR)") next to it.
 * Recognition runs on this computer; the original is never modified.
 */
export async function makeSearchable(doc: Document, force = false): Promise<void> {
  // Annotations and form values are copied from the database.
  await flushAll();
  const id = toast.loading("Recognizing text…", { description: doc.displayName, action: cancel });
  const progress = new Channel<OcrProgress>();
  progress.onmessage = (p) => {
    if (p.done >= p.total) {
      toast.loading("Saving searchable copy…", { id, description: doc.displayName, action: undefined });
      return;
    }
    toast.loading(`Recognizing text: page ${String(p.done + 1)} of ${String(p.total)}`, {
      id,
      description: doc.displayName,
      action: cancel,
    });
  };
  try {
    const result = await commands.makeSearchable(doc.id, force, progress);
    await invalidateLibrary(queryClient);
    const created = result.document;
    if (!created) {
      toast.info("This PDF is already searchable", {
        id,
        description: "Every page already has text.",
        action: { label: "Recognize anyway", onClick: () => void makeSearchable(doc, true) },
        duration: 10_000,
      });
      return;
    }
    const open = { label: "Open", onClick: () => useUi.getState().openDocument(created.id) };
    if (result.alreadyExisted) {
      toast.info(`A searchable copy is already in your library: “${created.displayName}”`, {
        id,
        action: open,
      });
      return;
    }
    const skipped = result.pagesSkipped
      ? ` · ${pluralize(result.pagesSkipped, "page")} already had text`
      : "";
    toast.success(`Saved “${created.displayName}”`, {
      id,
      description: `${pluralize(result.pagesRecognized, "page")} recognized, ${pluralize(result.words, "word")}${skipped}`,
      action: open,
    });
  } catch (error) {
    if (isAppError(error) && error.kind === "cancelled") {
      toast.info("Text recognition cancelled", { id, description: doc.displayName, action: undefined });
    } else {
      toast.error("Couldn't recognize the text", { id, description: errorMessage(error), action: undefined });
    }
  }
}
