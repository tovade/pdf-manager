import { useQueryClient } from "@tanstack/react-query";
import { Channel } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback } from "react";
import { toast } from "sonner";

import { commands, errorMessage, type ImportProgress, type ImportReport } from "@/lib/api";
import { pluralize } from "@/lib/format";
import { invalidateLibrary } from "@/lib/queries";
import { useSelection } from "@/stores/selection";

function summarize(report: ImportReport): void {
  const { imported, duplicates, failed } = report;
  const lines: string[] = [];
  if (duplicates.length) {
    const names = duplicates
      .slice(0, 3)
      .map((d) => `"${d.fileName}" is already in the library as "${d.existing.displayName}"`);
    lines.push(...names);
    if (duplicates.length > 3) lines.push(`…and ${duplicates.length - 3} more duplicates`);
  }
  if (failed.length) {
    lines.push(...failed.slice(0, 4).map((f) => `${f.fileName}: ${f.error.message}`));
    if (failed.length > 4) lines.push(`…and ${failed.length - 4} more failed`);
  }
  const description = lines.join("\n") || undefined;
  if (imported.length && !failed.length) {
    toast.success(`Imported ${pluralize(imported.length, "PDF")}`, { description });
  } else if (imported.length) {
    toast.warning(`Imported ${imported.length} of ${imported.length + failed.length + duplicates.length}`, {
      description,
      duration: 10_000,
    });
  } else if (failed.length) {
    toast.error(failed.length === 1 ? "Couldn't import the file" : `Couldn't import ${failed.length} files`, {
      description,
      duration: 10_000,
    });
  } else if (duplicates.length) {
    toast.info("Nothing new to import", { description });
  }
}

/** Returns `importPaths(paths, categoryId)` and `pickAndImport(categoryId)`. */
export function useImport() {
  const qc = useQueryClient();

  const importPaths = useCallback(
    async (paths: string[], categoryId: string | null) => {
      if (!paths.length) return;
      const toastId = toast.loading(`Importing ${pluralize(paths.length, "file")}…`);
      const progress = new Channel<ImportProgress>();
      progress.onmessage = (p) => {
        toast.loading(`Importing ${p.index + 1} of ${p.total}…`, { id: toastId, description: p.fileName });
      };
      try {
        const report = await commands.importFiles(paths, categoryId, progress);
        toast.dismiss(toastId);
        summarize(report);
        await invalidateLibrary(qc);
        if (report.imported.length) {
          useSelection.getState().set(report.imported.map((d) => d.id));
        }
      } catch (error) {
        toast.error("Import failed", { id: toastId, description: errorMessage(error) });
      }
    },
    [qc],
  );

  const pickAndImport = useCallback(
    async (categoryId: string | null) => {
      const picked = await open({
        multiple: true,
        directory: false,
        title: "Import PDFs",
        filters: [{ name: "PDF documents", extensions: ["pdf", "PDF"] }],
      });
      if (picked?.length) await importPaths(picked, categoryId);
    },
    [importPaths],
  );

  return { importPaths, pickAndImport };
}
