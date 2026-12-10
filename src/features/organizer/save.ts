import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { cancelSaves, flushAll } from "@/features/annotations/autosave";
import { useAnnotationStore } from "@/features/annotations/store";
import { forgetHistory } from "@/features/history/timeline";
import { forgetSearch } from "@/features/text/search-store";
import { commands, errorMessage, type ComposeRequest } from "@/lib/api";
import { t } from "@/lib/i18n";
import { invalidateLibrary, queryKeys } from "@/lib/queries";
import { useSelection } from "@/stores/selection";
import { useUi } from "@/stores/ui";
import { useViewerStore } from "@/stores/viewer";

/** Saves the organized pages as a new document. Returns true if the dialog can close. */
export async function saveComposed(qc: QueryClient, request: ComposeRequest): Promise<boolean> {
  // Annotations are copied from the database, so pending edits must be saved first.
  await flushAll();
  const id = toast.loading(request.deleteSources ? t("organizer.savingReplacing") : t("organizer.savingNew"));
  try {
    const result = await commands.composeDocument(request);
    const created = result.document;
    const { deletedIds } = result;
    if (deletedIds.length) {
      const ui = useUi.getState();
      const wasOpen = deletedIds.some((d) => ui.openDocs.includes(d));
      ui.closeDocuments(deletedIds);
      cancelSaves(deletedIds);
      useAnnotationStore.getState().forget(deletedIds);
      forgetHistory(deletedIds);
      forgetSearch(deletedIds);
      useViewerStore.getState().forget(deletedIds);
      for (const d of deletedIds) qc.removeQueries({ queryKey: queryKeys.annotations(d) });
      useSelection.getState().clear();
      // Replacing a document that was open: show its replacement instead.
      if (wasOpen) ui.openDocument(created.id);
    }
    await invalidateLibrary(qc);

    const open = { label: t("common.open"), onClick: () => useUi.getState().openDocument(created.id) };
    if (result.alreadyExisted) {
      toast.info(t("organizer.identicalExists", { name: created.displayName }), {
        id,
        action: open,
      });
    } else if (result.notDeleted.length) {
      toast.warning(t("organizer.savedNotDeleted", { name: created.displayName }), {
        id,
        description: result.notDeleted.map((n) => `${n.name}: ${n.error.message}`).join("\n"),
        duration: 15_000,
        action: open,
      });
    } else {
      toast.success(t("organizer.saved", { name: created.displayName }), { id, action: open });
    }
    return true;
  } catch (error) {
    toast.error(t("organizer.saveFailed"), { id, description: errorMessage(error) });
    return false;
  }
}
