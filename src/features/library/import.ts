import { useQueryClient } from "@tanstack/react-query";
import { Channel } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback } from "react";
import { toast } from "sonner";

import { commands, errorMessage, type ImportProgress, type ImportReport } from "@/lib/api";
import { LIBRARY_EXTENSIONS } from "@/lib/document-format";
import { t } from "@/lib/i18n";
import { invalidateLibrary } from "@/lib/queries";
import { useSelection } from "@/stores/selection";

function summarize(report: ImportReport): void {
  const { imported, duplicates, failed } = report;
  const lines: string[] = [];
  if (duplicates.length) {
    const names = duplicates
      .slice(0, 3)
      .map((d) => t("import.duplicate", { file: d.fileName, existing: d.existing.displayName }));
    lines.push(...names);
    if (duplicates.length > 3) lines.push(t("import.moreDuplicates", { count: duplicates.length - 3 }));
  }
  if (failed.length) {
    lines.push(...failed.slice(0, 4).map((f) => `${f.fileName}: ${f.error.message}`));
    if (failed.length > 4) lines.push(t("import.moreFailed", { count: failed.length - 4 }));
  }
  const description = lines.join("\n") || undefined;
  if (imported.length && !failed.length) {
    toast.success(t("import.imported", { count: imported.length }), { description });
  } else if (imported.length) {
    toast.warning(
      t("import.partial", {
        imported: imported.length,
        total: imported.length + failed.length + duplicates.length,
      }),
      {
        description,
        duration: 10_000,
      },
    );
  } else if (failed.length) {
    toast.error(
      failed.length === 1 ? t("import.failedOne") : t("import.failedMany", { count: failed.length }),
      {
        description,
        duration: 10_000,
      },
    );
  } else if (duplicates.length) {
    toast.info(t("import.nothingNew"), { description });
  }
}

/** Returns `importPaths(paths, categoryId)` and `pickAndImport(categoryId)`. */
export function useImport() {
  const qc = useQueryClient();

  const importPaths = useCallback(
    async (paths: string[], categoryId: string | null) => {
      if (!paths.length) return;
      const toastId = toast.loading(t("import.starting", { count: paths.length }));
      const progress = new Channel<ImportProgress>();
      progress.onmessage = (p) => {
        toast.loading(t("import.progress", { current: p.index + 1, total: p.total }), {
          id: toastId,
          description: p.fileName,
        });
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
        toast.error(t("import.failed"), { id: toastId, description: errorMessage(error) });
      }
    },
    [qc],
  );

  const pickAndImport = useCallback(
    async (categoryId: string | null) => {
      const picked = await open({
        multiple: true,
        directory: false,
        title: t("import.dialogTitle"),
        filters: [
          {
            name: t("import.filterName"),
            extensions: LIBRARY_EXTENSIONS.flatMap((e) => [e, e.toUpperCase()]),
          },
        ],
      });
      if (picked?.length) await importPaths(picked, categoryId);
    },
    [importPaths],
  );

  return { importPaths, pickAndImport };
}
