import { save } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { create } from "zustand";

import { saveNow } from "@/features/annotations/autosave";
import { saveFormsNow } from "@/features/forms/autosave";
import { commands, errorMessage, type Document } from "@/lib/api";
import { t } from "@/lib/i18n";
import { invalidateLibrary } from "@/lib/queries";
import { queryClient } from "@/lib/query-client";
import { useUi } from "@/stores/ui";

const FILLABLE_KEY = "pdfshelf.export.fillableForms";

function readFillable(): boolean {
  try {
    return localStorage.getItem(FILLABLE_KEY) === "1";
  } catch {
    return false; // Storage unavailable: use the default (flattened).
  }
}

interface ExportPrefs {
  /** Keep form fields editable in exported copies (default: flattened into the page). */
  fillableForms: boolean;
  setFillableForms: (value: boolean) => void;
}

export const useExportPrefs = create<ExportPrefs>()((set) => ({
  fillableForms: readFillable(),
  setFillableForms: (fillableForms) => {
    try {
      localStorage.setItem(FILLABLE_KEY, fillableForms ? "1" : "0");
    } catch {
      // Storage unavailable: the choice lasts for this session only.
    }
    set({ fillableForms });
  },
}));

const fillableForms = () => useExportPrefs.getState().fillableForms;

/** Exports a copy to a location the user picks (outside the library). Resolves to whether
 * a file was written. */
export async function exportCopy(doc: Document): Promise<boolean> {
  await Promise.all([saveNow(doc.id), saveFormsNow(doc.id)]);
  const dest = await save({
    title: t("export.dialogTitle"),
    defaultPath: `${t("export.fileName", { name: doc.displayName })}.pdf`,
    filters: [{ name: t("export.filterName"), extensions: ["pdf"] }],
  });
  if (!dest) return false;
  const id = toast.loading(t("export.exporting"));
  try {
    const result = await commands.exportDocument(doc.id, { kind: "copy", dest }, fillableForms());
    toast.success(t("export.exported"), { id, description: result.path });
    return true;
  } catch (error) {
    toast.error(t("export.failed"), { id, description: errorMessage(error) });
    return false;
  }
}

/** Adds an exported copy to the library next to the original ("Name (annotated)"). */
export async function saveAsNewVersion(doc: Document): Promise<void> {
  await Promise.all([saveNow(doc.id), saveFormsNow(doc.id)]);
  const id = toast.loading(t("export.savingVersion"));
  try {
    const result = await commands.exportDocument(doc.id, { kind: "newVersion" }, fillableForms());
    await invalidateLibrary(queryClient);
    const created = result.document;
    if (!created) throw new Error(t("export.noDocument"));
    toast[result.alreadyExisted ? "info" : "success"](
      result.alreadyExisted ? t("export.versionExists") : t("export.saved", { name: created.displayName }),
      {
        id,
        action: { label: t("common.open"), onClick: () => useUi.getState().openDocument(created.id) },
      },
    );
  } catch (error) {
    toast.error(t("export.versionFailed"), { id, description: errorMessage(error) });
  }
}
