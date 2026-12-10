import { create } from "zustand";

import { displayRectToUser, displaySize, type PageBox } from "@/features/annotations/geometry";
import { matchRanges, type PageText } from "@/features/text/search";

import { findAddresses } from "./autolink";
import type { PageLink } from "./links";

/**
 * Addresses found in page text, as links. The text layer finds them (it has the laid-out
 * text, so the areas are exact) and the link layer shows them with the PDF's own links.
 */
interface AutoLinkStore {
  pages: Record<string, PageLink[]>;
  set: (key: string, links: PageLink[] | null) => void;
}

export const useAutoLinkStore = create<AutoLinkStore>()((set) => ({
  pages: {},
  set: (key, links) =>
    set((s) => {
      const has = key in s.pages;
      if (!links?.length) {
        if (!has) return s;
        const { [key]: _removed, ...rest } = s.pages;
        return { pages: rest };
      }
      return { pages: { ...s.pages, [key]: links } };
    }),
}));

export const autoLinkKey = (docId: string, pageIndex: number) => `${docId}:${String(pageIndex)}`;

const NONE: PageLink[] = [];
export const useAutoLinks = (docId: string, pageIndex: number): PageLink[] =>
  useAutoLinkStore((s) => s.pages[autoLinkKey(docId, pageIndex)] ?? NONE);

/**
 * Links for the addresses in a rendered text layer: one clickable area per line an address
 * covers, measured from the laid-out spans (`divs[i]` shows `page.runs[i]`).
 */
export function linksFromTextLayer(
  page: PageText,
  divs: readonly HTMLElement[],
  root: HTMLElement,
  pageIndex: number,
  box: PageBox,
): PageLink[] {
  const found = findAddresses(page.text);
  if (!found.length) return [];
  const base = root.getBoundingClientRect();
  const scale = base.width / displaySize(box).width;
  if (!(scale > 0)) return [];
  return found.flatMap((address, i) => {
    const rects = matchRanges(page, address).flatMap((r) => {
      const node = divs[r.run]?.firstChild;
      if (!(node instanceof Text)) return [];
      const range = document.createRange();
      range.setStart(node, Math.min(r.from, node.length));
      range.setEnd(node, Math.min(r.to, node.length));
      return [...range.getClientRects()];
    });
    return rects.map((cr, k): PageLink => {
      const u = displayRectToUser(box, {
        x: (cr.left - base.left) / scale,
        y: (cr.top - base.top) / scale,
        width: cr.width / scale,
        height: cr.height / scale,
      });
      return {
        id: `auto:${String(i)}:${String(k)}`,
        pageIndex,
        rect: [u.x, u.y, u.x + u.width, u.y + u.height],
        box,
        target: { kind: "url", url: address.url },
      };
    });
  });
}

/** True if two user-space rects overlap. */
export function overlaps(a: PageLink["rect"], b: PageLink["rect"]): boolean {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}
