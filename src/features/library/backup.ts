import type { QueryClient } from "@tanstack/react-query";
import { Channel } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";

import { flushAll } from "@/features/annotations/autosave";
import { useAnnotationStore } from "@/features/annotations/store";
import { useFormStore } from "@/features/forms/store";
import { commands, errorMessage, type BackupIssue, type BackupProgress } from "@/lib/api";
import { formatBytes, pluralize } from "@/lib/format";
import { invalidateLibrary, queryKeys } from "@/lib/queries";

const EXTENSION = "pdfshelf-backup";

function progressChannel(toastId: string | number, verb: string): Channel<BackupProgress> {
  const channel = new Channel<BackupProgress>();
  channel.onmessage = (p) => {
    if (p.done >= p.total) return;
    toast.loading(`${verb} ${p.done + 1} of ${p.total}…`, { id: toastId, description: p.name });
  };
  return channel;
}

function issueLines(issues: readonly BackupIssue[], max = 4): string[] {
  const lines = issues.slice(0, max).map((i) => `${i.name}: ${i.error.message}`);
  if (issues.length > max) lines.push(`…and ${issues.length - max} more`);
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
    title: "Back up library",
    defaultPath: `PDFShelf backup ${today()}.${EXTENSION}`,
    filters: [{ name: "PDFShelf backup", extensions: [EXTENSION] }],
  });
  if (!dest) return;
  const id = toast.loading("Backing up…");
  try {
    const report = await commands.createBackup(dest, progressChannel(id, "Backing up"));
    const summary = `${pluralize(report.documents, "PDF")}, ${pluralize(report.categories, "category", "categories")} · ${formatBytes(report.sizeBytes)}`;
    if (report.skipped.length) {
      toast.warning(`Backed up, but ${pluralize(report.skipped.length, "PDF")} couldn't be included`, {
        id,
        description: [summary, ...issueLines(report.skipped)].join("\n"),
        duration: 15_000,
      });
    } else {
      toast.success("Library backed up", { id, description: `${summary}\n${report.path}` });
    }
  } catch (error) {
    toast.error("Backup failed", { id, description: errorMessage(error) });
  }
}

/** Asks for a backup file. Returns its path, or null if cancelled. */
export async function pickBackupFile(): Promise<string | null> {
  const picked = await open({
    multiple: false,
    directory: false,
    title: "Restore from backup",
    filters: [{ name: "PDFShelf backup", extensions: [EXTENSION] }],
  });
  return picked ?? null;
}

/**
 * Merges a backup into the library (nothing is removed), then refreshes the library and the
 * annotations of open documents that received annotations from the backup.
 */
export async function restoreLibrary(qc: QueryClient, src: string): Promise<void> {
  await flushAll();
  const id = toast.loading("Restoring…");
  try {
    const summary = await commands.restoreBackup(src, progressChannel(id, "Restoring"));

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
      summary.imported && `${pluralize(summary.imported, "PDF")} added`,
      summary.categoriesCreated && `${pluralize(summary.categoriesCreated, "category", "categories")} added`,
      summary.annotationsAdded && `${pluralize(summary.annotationsAdded, "annotation")} added`,
      summary.duplicates && `${pluralize(summary.duplicates, "PDF")} already in your library`,
    ].filter(Boolean);
    const description = [parts.join(" · "), ...issueLines(summary.failed)].filter(Boolean).join("\n");
    if (summary.failed.length) {
      toast.warning(
        `Restored, but ${summary.failed.length} item${summary.failed.length === 1 ? "" : "s"} failed`,
        {
          id,
          description,
          duration: 15_000,
        },
      );
    } else if (summary.imported || summary.categoriesCreated || summary.annotationsAdded) {
      toast.success("Backup restored", { id, description });
    } else {
      toast.info("Nothing new to restore", {
        id,
        description: "Everything in the backup is already in your library.",
      });
    }
  } catch (error) {
    toast.error("Restore failed", { id, description: errorMessage(error) });
  }
}
