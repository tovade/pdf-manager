import type { PDFDocumentProxy } from "pdfjs-dist";
import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";

import { buildPageText, type PageText } from "./search";

/**
 * A page's text, extracted once per loaded document: the text layer (selection) and search
 * both use it, so their runs line up one to one.
 */
export interface LoadedText {
  content: TextContent;
  page: PageText;
}

const cache = new WeakMap<PDFDocumentProxy, Map<number, Promise<LoadedText>>>();

const isTextItem = (item: TextContent["items"][number]): item is TextItem => "str" in item;

export function pageText(pdf: PDFDocumentProxy, index: number): Promise<LoadedText> {
  let pages = cache.get(pdf);
  if (!pages) {
    pages = new Map();
    cache.set(pdf, pages);
  }
  let loaded = pages.get(index);
  if (!loaded) {
    loaded = pdf
      .getPage(index + 1)
      .then((p) => p.getTextContent())
      .then((content) => ({ content, page: buildPageText(content.items.filter(isTextItem)) }));
    // A failed read shouldn't stick (e.g. cancelled while the document was closing).
    loaded.catch(() => pages.delete(index));
    pages.set(index, loaded);
  }
  return loaded;
}
