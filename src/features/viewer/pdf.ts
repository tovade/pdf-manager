import { convertFileSrc } from "@tauri-apps/api/core";
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useEffect, useState } from "react";

import type { Document } from "@/lib/api";

import type { PageSize } from "./layout";

GlobalWorkerOptions.workerSrc = workerUrl;

/** Support files are served locally (see the `pdfjsAssets` Vite plugin). */
const ASSETS = `${window.location.origin}/pdfjs`;

/** Display info for one page. `view` is the PDF user-space box ([x0, y0, x1, y1]). */
export interface PageInfo extends PageSize {
  rotation: number;
  view: [number, number, number, number];
}

export type PdfState =
  | { status: "loading" }
  | { status: "error"; title: string; message: string }
  | { status: "ready"; pdf: PDFDocumentProxy; pages: PageInfo[] };

export function describePdfError(error: unknown): { title: string; message: string } {
  const name = typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";
  if (name === "PasswordException")
    return {
      title: "Password-protected PDF",
      message: "This PDF is password-protected. Password-protected PDFs aren't supported yet.",
    };
  if (name === "InvalidPDFException")
    return { title: "Can't open this PDF", message: "The file is damaged or isn't a valid PDF." };
  if (name === "ResponseException" || name === "MissingPDFException")
    return { title: "File not found", message: "The file for this PDF is missing from the library folder." };
  return {
    title: "Can't open this PDF",
    message: error instanceof Error ? error.message : "An unknown error occurred while loading the file.",
  };
}

async function collectPages(pdf: PDFDocumentProxy, isCancelled: () => boolean): Promise<PageInfo[]> {
  const out: PageInfo[] = new Array<PageInfo>(pdf.numPages);
  const BATCH = 32;
  for (let start = 0; start < pdf.numPages; start += BATCH) {
    if (isCancelled()) return out;
    const end = Math.min(pdf.numPages, start + BATCH);
    const pages = await Promise.all(
      Array.from({ length: end - start }, (_, k) => pdf.getPage(start + k + 1)),
    );
    pages.forEach((page, k) => {
      const vp = page.getViewport({ scale: 1 });
      const [x0 = 0, y0 = 0, x1 = vp.width, y1 = vp.height] = page.view;
      out[start + k] = { width: vp.width, height: vp.height, rotation: page.rotate, view: [x0, y0, x1, y1] };
    });
  }
  return out;
}

/** Loads a library document with pdf.js (range requests via the asset protocol). */
export function usePdfDocument(doc: Document | undefined): PdfState {
  const path = doc?.path;
  const missing = doc?.missing ?? false;
  const hash = doc?.hash;
  const key = `${path ?? ""}|${hash ?? ""}`;
  // Results are tagged with the key they were loaded for, so a stale result reads as loading.
  const [result, setResult] = useState<{ key: string; state: PdfState } | null>(null);

  useEffect(() => {
    if (!path || missing) return;
    let cancelled = false;
    const setState = (state: PdfState) => setResult({ key: `${path}|${hash ?? ""}`, state });
    const task = getDocument({
      url: convertFileSrc(path),
      cMapUrl: `${ASSETS}/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${ASSETS}/standard_fonts/`,
      iccUrl: `${ASSETS}/iccs/`,
      wasmUrl: `${ASSETS}/wasm/`,
      enableXfa: false,
      // Fetch only what's needed for visible pages (big files stay responsive).
      disableAutoFetch: true,
      rangeChunkSize: 256 * 1024,
    });
    task.promise
      .then(async (pdf) => {
        const pages = await collectPages(pdf, () => cancelled);
        if (!cancelled) setState({ status: "ready", pdf, pages });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ status: "error", ...describePdfError(error) });
      });
    return () => {
      cancelled = true;
      void task.destroy();
    };
    // Reload when the file content changes (hash), not on unrelated metadata updates.
  }, [path, missing, hash]);

  if (missing) return { status: "error", ...describePdfError({ name: "MissingPDFException" }) };
  return result?.key === key ? result.state : { status: "loading" };
}
