import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useState } from "react";

import type { PageInfo } from "@/features/viewer/pdf";

import { destFraction, parseExplicitDest, parseLink, type LinkTarget, type PageLink } from "./links";

/** Links per page, per loaded document (pages scroll in and out, so loads are cached). */
const cache = new WeakMap<PDFDocumentProxy, Map<number, Promise<PageLink[]>>>();

function loadPageLinks(pdf: PDFDocumentProxy, index: number, info: PageInfo): Promise<PageLink[]> {
  let pages = cache.get(pdf);
  if (!pages) {
    pages = new Map();
    cache.set(pdf, pages);
  }
  let links = pages.get(index);
  if (!links) {
    const box = { view: info.view, rotation: info.rotation };
    links = pdf
      .getPage(index + 1)
      .then((page) => page.getAnnotations({ intent: "display" }))
      .then((annotations: unknown[]) => annotations.flatMap((raw) => parseLink(raw, index, box) ?? []))
      .catch((error: unknown) => {
        if (pages.get(index) === links) pages.delete(index);
        console.warn("Couldn't read the page's links", error);
        return [];
      });
    pages.set(index, links);
  }
  return links;
}

const NONE: PageLink[] = [];

/** The followable links of one page ([] while loading). */
export function usePageLinks(pdf: PDFDocumentProxy, index: number, info: PageInfo): PageLink[] {
  const [result, setResult] = useState<{ pdf: PDFDocumentProxy; index: number; links: PageLink[] } | null>(
    null,
  );
  useEffect(() => {
    let alive = true;
    void loadPageLinks(pdf, index, info).then((links) => {
      if (alive) setResult({ pdf, index, links });
    });
    return () => {
      alive = false;
    };
  }, [pdf, index, info]);
  return result?.pdf === pdf && result.index === index ? result.links : NONE;
}

/** A place in the document: page index and how far down it (0 = top). */
export interface DocPosition {
  pageIndex: number;
  fraction: number;
}

async function pageIndexOf(pdf: PDFDocumentProxy, page: unknown): Promise<number | null> {
  if (typeof page === "number" && Number.isInteger(page)) return page;
  if (typeof page === "object" && page !== null && "num" in page && "gen" in page) {
    try {
      return await pdf.getPageIndex(page as { num: number; gen: number });
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Where an internal link goes, or null if it can't be resolved (unknown name, bad page).
 * `current` is the page the link is on (for next/previous page actions).
 */
export async function resolveTarget(
  pdf: PDFDocumentProxy,
  pages: readonly PageInfo[],
  target: Exclude<LinkTarget, { kind: "url" }>,
  current: number,
): Promise<DocPosition | null> {
  const last = pages.length - 1;
  const clampPage = (i: number) => (i >= 0 && i <= last ? i : null);
  if (target.kind === "action") {
    const pageIndex = {
      NextPage: Math.min(last, current + 1),
      PrevPage: Math.max(0, current - 1),
      FirstPage: 0,
      LastPage: last,
    }[target.action];
    return { pageIndex, fraction: 0 };
  }
  const explicit = typeof target.dest === "string" ? await pdf.getDestination(target.dest) : target.dest;
  if (!Array.isArray(explicit)) return null;
  const point = parseExplicitDest(explicit as unknown[]);
  if (!point) return null;
  const found = await pageIndexOf(pdf, point.page);
  const pageIndex = found === null ? null : clampPage(found);
  const info = pageIndex === null ? undefined : pages[pageIndex];
  if (pageIndex === null || !info) return null;
  const box = { view: info.view, rotation: info.rotation };
  return { pageIndex, fraction: destFraction(box, point.left, point.top) };
}
