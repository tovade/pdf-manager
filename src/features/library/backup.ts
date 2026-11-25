import type { QueryClient } from "@tanstack/react-query";
import { Channel } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";

import { flushAll } from "@/features/annotations/autosave";
import { useAnnotationStore } from "@/features/annotations/store";
import { useFormStore } from "@/features/forms/store";
import { commands, errorMessage, type BackupIssue, type BackupProgress } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { t } from "@/lib/i18n";
import { invalidateLibrary, queryKeys } from "@/lib/queries";

const EXTENSION = "pdfshelf-backup";

function progressChannel(
  toastId: string | number,
  message: (current: number, total: number) => string,
): Channel<BackupProgress> {
  const channel = new Channel<BackupProgress>();
  channel.onmessage = (p) => {
    if (p.done >= p.total) return;
    toast.loading(message(p.done + 1, p.total), { id: toastId, description: p.name });
  };
  return channel;
}

function issueLines(issues: readonly BackupIssue[], max = 4): string[] {
  const lines = issues.slice(0, max).map((i) => `${i.name}: ${i.error.message}`);
  if (issues.length > max) lines.push(t("common.andMore", { count: issues.length - max }));
  return lines;
}

function today(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Saves every PDF, category and annotation into one `.pdfshelf-backup` file. */
export async function backUpLibrary(): Promise<void> {
  // Unsaved annotation edits belong in the backup.
  await flushAll();
  const dest = await save({
    title: t("backup.saveTitle"),
    defaultPath: `${t("backup.fileName", { date: today() })}.${EXTENSION}`,
    filters: [{ name: t("backup.filterName"), extensions: [EXTENSION] }],
  });
  if (!dest) return;
  const id = toast.loading(t("backup.backingUp"));
  try {
    const report = await commands.createBackup(
      dest,
      progressChannel(id, (current, total) => t("backup.backingUpProgress", { current, total })),
    );
    const summary = t("backup.summary", {
      pdfs: t("common.documents", { count: report.documents }),
      categories: t("backup.categories", { count: report.categories }),
      size: formatBytes(report.sizeBytes),
    });
    if (report.skipped.length) {
      toast.warning(t("backup.skipped", { count: report.skipped.length }), {
        id,
        description: [summary, ...issueLines(report.skipped)].join("\n"),
        duration: 15_000,
      });
    } else {
      toast.success(t("backup.done"), { id, description: `${summary}\n${report.path}` });
    }
  } catch (error) {
    toast.error(t("backup.failed"), { id, description: errorMessage(error) });
  }
}

/** Asks for a backup file. Returns its path, or null if cancelled. */
export async function pickBackupFile(): Promise<string | null> {
  const picked = await open({
    multiple: false,
    directory: false,
    title: t("backup.restoreTitle"),
    filters: [{ name: t("backup.filterName"), extensions: [EXTENSION] }],
  });
  return picked ?? null;
}

/**
 * Merges a backup into the library (nothing is removed), then refreshes the library and the
 * annotations of open documents that received annotations from the backup.
 */
export async function restoreLibrary(qc: QueryClient, src: string): Promise<void> {
  await flushAll();
  const id = toast.loading(t("backup.restoring"));
  try {
    const summary = await commands.restoreBackup(
      src,
      progressChannel(id, (current, total) => t("backup.restoringProgress", { current, total })),
    );

    await Promise.all([invalidateLibrary(qc), qc.invalidateQueries({ queryKey: queryKeys.categories })]);
    const store = useAnnotationStore.getState();
    const reload = summary.updatedDocumentIds.filter((docId) => {
      const doc = store.docs[docId];
      // Keep a document that has unsaved edits as it is; the new annotations show next time.
      return !doc?.dirty.size;
    });
    for (const docId of summary.updatedDocumentIds)
      qc.removeQueries({ queryKey: queryKeys.annotations(docId) });
    store.forget(reload);
    // Form values restored into those documents are reloaded the same way.
    useFormStore.getState().forget(
      summary.updatedDocumentIds.filter((docId) => {
        const forms = useFormStore.getState().docs[docId];
        return !forms || forms.revision === forms.savedRevision;
      }),
    );

    const parts = [
      summary.imported && t("backup.pdfsAdded", { count: summary.imported }),
      summary.categoriesCreated && t("backup.categoriesAdded", { count: summary.categoriesCreated }),
      summary.annotationsAdded && t("backup.annotationsAdded", { count: summary.annotationsAdded }),
      summary.duplicates && t("backup.duplicates", { count: summary.duplicates }),
    ].filter(Boolean);
    const description = [parts.join(" · "), ...issueLines(summary.failed)].filter(Boolean).join("\n");
    if (summary.failed.length) {
      toast.warning(t("backup.restorePartial", { count: summary.failed.length }), {
        id,
        description,
        duration: 15_000,
      });
    } else if (summary.imported || summary.categoriesCreated || summary.annotationsAdded) {
      toast.success(t("backup.restored"), { id, description });
    } else {
      toast.info(t("backup.nothingNew"), {
        id,
        description: t("backup.nothingNewDescription"),
      });
    }
  } catch (error) {
    toast.error(t("backup.restoreFailed"), { id, description: errorMessage(error) });
  }
}
