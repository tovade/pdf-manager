import type { PDFDocumentProxy } from "pdfjs-dist";
import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";

import { buildPageText, type PageText, type TextRun } from "./search";

/**
 * A page's text, extracted once per loaded document: the text layer (selection) and search
 * both use it, so their runs line up one to one.
 */
export interface LoadedText {
  content: TextContent;
  page: PageText;
}

/** Full pdf.js TextContent is only needed by mounted text layers, so keep a small LRU. */
const MAX_CONTENT_PAGES = 12;

const contentCache = new WeakMap<PDFDocumentProxy, Map<number, Promise<LoadedText>>>();
/** Compact PageText cache for search (drops pdf.js styles and non-search item fields). */
const searchCache = new WeakMap<PDFDocumentProxy, Map<number, Promise<PageText>>>();

const isTextItem = (item: TextContent["items"][number]): item is TextItem => "str" in item;

function toCompactRuns(content: TextContent): TextRun[] {
  const runs: TextRun[] = [];
  for (const item of content.items) {
    if (!isTextItem(item)) continue;
    runs.push({
      str: item.str,
      hasEOL: item.hasEOL,
      transform: item.transform,
      height: item.height,
    });
  }
  return runs;
}

function getMap<V>(weak: WeakMap<PDFDocumentProxy, Map<number, V>>, pdf: PDFDocumentProxy): Map<number, V> {
  let pages = weak.get(pdf);
  if (!pages) {
    pages = new Map();
    weak.set(pdf, pages);
  }
  return pages;
}

/** Loads full TextContent + compact PageText (used by mounted TextLayerView). */
export function pageText(pdf: PDFDocumentProxy, index: number): Promise<LoadedText> {
  const pages = getMap(contentCache, pdf);
  const existing = pages.get(index);
  if (existing) {
    // Refresh LRU order.
    pages.delete(index);
    pages.set(index, existing);
    return existing;
  }
  const searchPages = getMap(searchCache, pdf);
  const loaded = pdf
    .getPage(index + 1)
    .then((p) => p.getTextContent())
    .then((content) => ({ content, page: buildPageText(toCompactRuns(content)) }));
  // A failed read shouldn't stick (e.g. cancelled while the document was closing).
  loaded.catch(() => {
    if (pages.get(index) === loaded) pages.delete(index);
  });
  pages.set(index, loaded);
  if (pages.size > MAX_CONTENT_PAGES) {
    const oldest = pages.keys().next().value;
    if (oldest !== undefined) pages.delete(oldest);
  }
  if (!searchPages.has(index)) {
    const compact = loaded.then((l) => l.page);
    compact.catch(() => {
      if (searchPages.get(index) === compact) searchPages.delete(index);
    });
    searchPages.set(index, compact);
  }
  return loaded;
}

/** Loads compact PageText for full-document search without retaining full TextContent objects. */
export function pageSearchText(pdf: PDFDocumentProxy, index: number): Promise<PageText> {
  const searchPages = getMap(searchCache, pdf);
  const existing = searchPages.get(index);
  if (existing) return existing;

  const content = contentCache.get(pdf)?.get(index);
  const loaded = content
    ? content.then((l) => l.page)
    : pdf
        .getPage(index + 1)
        .then((p) => p.getTextContent())
        .then((tc) => buildPageText(toCompactRuns(tc)));
  loaded.catch(() => {
    if (searchPages.get(index) === loaded) searchPages.delete(index);
  });
  searchPages.set(index, loaded);
  return loaded;
}
