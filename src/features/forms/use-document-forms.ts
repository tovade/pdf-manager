import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useMemo } from "react";

import { commands } from "@/lib/api";
import type { PageInfo } from "@/features/viewer/pdf";

import {
  groupFields,
  parseResetButton,
  parseWidget,
  type FormField,
  type ParsedWidget,
  type ResetButton,
} from "./fields";
import { bindFormStorage } from "./storage";
import { useFormStore } from "./store";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Pages (0-based) that have form fields, from pdf.js's field index. */
async function pagesWithFields(pdf: PDFDocumentProxy): Promise<number[]> {
  const objects: unknown = await pdf.getFieldObjects();
  if (!isRecord(objects) && !(objects instanceof Map)) return [];
  const lists: unknown[] = objects instanceof Map ? [...objects.values()] : Object.values(objects);
  const pages = new Set<number>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const o of list as unknown[]) {
      if (isRecord(o) && typeof o.page === "number" && o.page >= 0) pages.add(o.page);
    }
  }
  return [...pages].sort((a, b) => a - b);
}

/** Calculated fields in the order the PDF lists them (its /CO array, by widget id). */
async function calculationOrder(pdf: PDFDocumentProxy, fields: readonly FormField[]): Promise<string[]> {
  const ids = (await pdf.getCalculationOrderIds()) ?? [];
  const byId = new Map(fields.flatMap((f) => f.widgets.map((w) => [w.annotationId, f.name] as const)));
  return [...new Set(ids.flatMap((id) => byId.get(id) ?? []))];
}

/** All fillable fields of the document ([] for PDFs without a form, which is cheap). */
export async function loadFormFields(
  pdf: PDFDocumentProxy,
  pages: readonly PageInfo[],
): Promise<{ fields: FormField[]; resets: ResetButton[] }> {
  const parsed: ParsedWidget[] = [];
  const resets: ResetButton[] = [];
  for (const index of await pagesWithFields(pdf)) {
    const info = pages[index];
    if (!info) continue;
    const page = await pdf.getPage(index + 1);
    const annotations: unknown[] = await page.getAnnotations({ intent: "display" });
    for (const raw of annotations) {
      const box = { view: info.view, rotation: info.rotation };
      const widget = parseWidget(raw, index, box);
      if (widget) parsed.push(widget);
      const reset = parseResetButton(raw, index, box);
      if (reset) resets.push(reset);
    }
  }
  return { fields: groupFields(parsed), resets };
}

/**
 * Loads the document's form fields and saved values into the form store (once per session)
 * and connects them to pdf.js. Returns a key that changes whenever pages must re-render to
 * show changed values.
 */
export function useDocumentForms(
  docId: string,
  pdf: PDFDocumentProxy | null,
  pages: readonly PageInfo[] | null,
): string {
  const loaded = useFormStore((s) => s.docs[docId] !== undefined);
  const revision = useFormStore((s) => s.docs[docId]?.revision ?? -1);
  const display = useFormStore((s) => s.docs[docId]?.display);
  const hasFields = useFormStore((s) => (s.docs[docId]?.fields.length ?? 0) > 0);
  useEffect(() => (pdf ? bindFormStorage(docId, pdf) : undefined), [docId, pdf]);
  useEffect(() => {
    if (loaded || !pdf || !pages) return;
    // Read through an object so the async check sees the cleanup's update.
    const run = { cancelled: false };
    void (async () => {
      const { fields, resets } = await loadFormFields(pdf, pages);
      const saved = fields.length ? await commands.listFormValues(docId) : [];
      const order = fields.some((f) => f.scripts.calculate) ? await calculationOrder(pdf, fields) : [];
      if (!run.cancelled) useFormStore.getState().load(docId, fields, saved, order, resets);
    })().catch((error: unknown) => {
      // Leave the form unloaded rather than risk saving over values we couldn't read.
      console.warn("Couldn't load form fields", error);
    });
    return () => {
      run.cancelled = true;
    };
  }, [docId, pdf, pages, loaded]);
  // Formatted values can change without a revision bump (computed after a change).
  const displayKey = useMemo(() => JSON.stringify(display ?? {}), [display]);
  return hasFields ? `${String(revision)}:${displayKey}` : "";
}
