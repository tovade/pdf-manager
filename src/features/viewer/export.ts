import { save } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";

import { saveNow } from "@/features/annotations/autosave";
import { commands, errorMessage, type Document } from "@/lib/api";
import { invalidateLibrary } from "@/lib/queries";
import { queryClient } from "@/lib/query-client";
import { useUi } from "@/stores/ui";

/** Exports a flattened copy to a location the user picks (outside the library). */
export async function exportCopy(doc: Document): Promise<void> {
  await saveNow(doc.id);
  const dest = await save({
    title: "Export PDF with annotations",
    defaultPath: `${doc.displayName} (annotated).pdf`,
    filters: [{ name: "PDF document", extensions: ["pdf"] }],
  });
  if (!dest) return;
  const id = toast.loading("Exporting…");
  try {
    const result = await commands.exportDocument(doc.id, { kind: "copy", dest });
    toast.success("Exported", { id, description: result.path });
  } catch (error) {
    toast.error("Export failed", { id, description: errorMessage(error) });
  }
}

/** Adds a flattened copy to the library next to the original ("Name (annotated)"). */
export async function saveAsNewVersion(doc: Document): Promise<void> {
  await saveNow(doc.id);
  const id = toast.loading("Saving new version…");
  try {
    const result = await commands.exportDocument(doc.id, { kind: "newVersion" });
    await invalidateLibrary(queryClient);
    const created = result.document;
    if (!created) throw new Error("No document was created.");
    toast[result.alreadyExisted ? "info" : "success"](
      result.alreadyExisted ? "This version is already in your library" : `Saved “${created.displayName}”`,
      {
        id,
        action: { label: "Open", onClick: () => useUi.getState().openDocument(created.id) },
      },
    );
  } catch (error) {
    toast.error("Couldn't save a new version", { id, description: errorMessage(error) });
  }
}
