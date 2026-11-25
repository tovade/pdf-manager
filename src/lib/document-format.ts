import type { Document, DocumentFormat } from "./api";
import { t } from "./i18n";

/**
 * File extensions the library imports (`DocumentFormat` in `src-tauri/src/storage/format.rs`;
 * the backend also checks the content).
 */
export const LIBRARY_EXTENSIONS: readonly DocumentFormat[] = ["pdf", "docx", "pptx", "xlsx"];

/** True if the path's extension is one the library can import. */
export function isLibraryFile(path: string): boolean {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return path.includes(".") && (LIBRARY_EXTENSIONS as readonly string[]).includes(ext);
}

/**
 * PDFs open in the viewer and can be annotated, filled, organized and OCR'd. Office documents
 * are only stored and organized; they open in the system's default app.
 */
export function isPdf(doc: Pick<Document, "format">): boolean {
  return doc.format === "pdf";
}

/** Name of the kind of app a format opens in ("Word", "PowerPoint", …). */
export function formatLabel(format: DocumentFormat): string {
  return t(`library.formats.${format}`);
}

/** "3 pages" / "12 slides" / "2 sheets"; just the format for Word files of unknown length. */
export function countLabel(doc: Pick<Document, "format" | "pageCount">): string {
  const count = doc.pageCount;
  switch (doc.format) {
    case "pptx":
      return t("common.slides", { count });
    case "xlsx":
      return t("common.sheets", { count });
    case "docx":
      return count > 0 ? t("common.pages", { count }) : formatLabel(doc.format);
    case "pdf":
      return t("common.pages", { count });
  }
}
