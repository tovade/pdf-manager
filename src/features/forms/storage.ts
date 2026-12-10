/**
 * Shows entered values through pdf.js itself: values go into `pdf.annotationStorage` and
 * pages render with `AnnotationMode.ENABLE_STORAGE`, so pdf.js draws each filled field in the
 * PDF's own font, color, alignment, comb boxes and checkbox style. Fields the user didn't
 * change have no entry, so they keep the PDF's original appearance exactly.
 *
 * The sync runs synchronously on every store change (not in a React effect), so storage is
 * up to date before pages re-render.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";

import type { FormValue } from "@/lib/api";

import type { FormField } from "./fields";
import { useFormStore } from "./store";

export interface StorageEntry {
  value: string | boolean | string[];
  /** Shown instead of `value` (e.g. a formatted number). */
  formattedValue?: string | null;
}

/** Storage entries (by widget annotation id) that make pdf.js draw `values`. */
export function storageEntries(
  fields: readonly FormField[],
  values: Readonly<Record<string, FormValue>>,
  display: Readonly<Record<string, string | undefined>> = {},
): Map<string, StorageEntry> {
  const out = new Map<string, StorageEntry>();
  for (const field of fields) {
    const v = values[field.name];
    if (!v) continue;
    for (const w of field.widgets) {
      if (!w.annotationId) continue;
      switch (v.kind) {
        case "text":
          out.set(w.annotationId, { value: v.value, formattedValue: display[field.name] ?? null });
          break;
        case "checkbox":
          out.set(w.annotationId, { value: v.checked });
          break;
        case "radio":
          out.set(w.annotationId, { value: v.selected !== null && v.selected === w.exportValue });
          break;
        case "choice":
          out.set(w.annotationId, {
            value: field.multiSelect && !field.combo ? v.selected : (v.selected[0] ?? ""),
          });
          break;
        case "signature":
          // Drawn by the app's overlay, not by pdf.js.
          break;
      }
    }
  }
  return out;
}

const bound = new Map<string, { pdf: PDFDocumentProxy; keys: Set<string> }>();

function apply(docId: string): void {
  const binding = bound.get(docId);
  const doc = useFormStore.getState().docs[docId];
  if (!binding || !doc) return;
  const storage = binding.pdf.annotationStorage;
  const entries = storageEntries(doc.fields, doc.values, doc.display);
  // Fields set back to the PDF's value: drop their entry so pdf.js uses the original look.
  for (const key of binding.keys) if (!entries.has(key)) storage.remove(key);
  for (const [key, entry] of entries) storage.setValue(key, entry);
  binding.keys = new Set(entries.keys());
}

useFormStore.subscribe((state, prev) => {
  for (const docId of bound.keys()) {
    const cur = state.docs[docId];
    const old = prev.docs[docId];
    if (
      cur !== old &&
      (cur?.values !== old?.values || cur?.display !== old?.display || cur?.fields !== old?.fields)
    ) {
      apply(docId);
    }
  }
});

/** Connects a document's form values to its loaded pdf.js document. Returns the cleanup. */
export function bindFormStorage(docId: string, pdf: PDFDocumentProxy): () => void {
  bound.set(docId, { pdf, keys: new Set() });
  apply(docId);
  return () => {
    if (bound.get(docId)?.pdf === pdf) bound.delete(docId);
  };
}
