import { Channel } from "@tauri-apps/api/core";
import { toast } from "sonner";

import { flushAll } from "@/features/annotations/autosave";
import { commands, errorMessage, isAppError, type Document, type OcrProgress } from "@/lib/api";
import { t } from "@/lib/i18n";
import { invalidateLibrary } from "@/lib/queries";
import { queryClient } from "@/lib/query-client";
import { useUi } from "@/stores/ui";

const cancel = { label: t("common.cancel"), onClick: () => void commands.cancelOcr() };

/**
 * Recognizes the text of a scanned PDF and adds a searchable copy ("Name (OCR)") next to it.
 * Recognition runs on this computer; the original is never modified.
 */
export async function makeSearchable(doc: Document, force = false): Promise<void> {
  // Annotations and form values are copied from the database.
  await flushAll();
  const id = toast.loading(t("ocr.recognizing"), { description: doc.displayName, action: cancel });
  const progress = new Channel<OcrProgress>();
  progress.onmessage = (p) => {
    if (p.done >= p.total) {
      toast.loading(t("ocr.saving"), { id, description: doc.displayName, action: undefined });
      return;
    }
    toast.loading(t("ocr.progress", { current: p.done + 1, total: p.total }), {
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
      toast.info(t("ocr.alreadySearchable"), {
        id,
        description: t("ocr.alreadySearchableDescription"),
        action: { label: t("ocr.recognizeAnyway"), onClick: () => void makeSearchable(doc, true) },
        duration: 10_000,
      });
      return;
    }
    const open = { label: t("common.open"), onClick: () => useUi.getState().openDocument(created.id) };
    if (result.alreadyExisted) {
      toast.info(t("ocr.copyExists", { name: created.displayName }), {
        id,
        action: open,
      });
      return;
    }
    const skipped = result.pagesSkipped ? t("ocr.skipped", { count: result.pagesSkipped }) : "";
    toast.success(t("ocr.saved", { name: created.displayName }), {
      id,
      description:
        t("ocr.recognized", {
          count: result.pagesRecognized,
          words: t("ocr.words", { count: result.words }),
        }) + skipped,
      action: open,
    });
  } catch (error) {
    if (isAppError(error) && error.kind === "cancelled") {
      toast.info(t("ocr.cancelled"), { id, description: doc.displayName, action: undefined });
    } else {
      toast.error(t("ocr.failed"), { id, description: errorMessage(error), action: undefined });
    }
  }
}
