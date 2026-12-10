import { useCallback, useEffect, useRef } from "react";

import type { DocPosition } from "@/features/links/use-page-links";
import { destFraction } from "@/features/links/links";
import type { PageInfo } from "@/features/viewer/pdf";
import { isMac } from "@/stores/selection";

import { selectedPdfText } from "./clipboard";
import { closeSearch, docSearch, openSearch, stepHit, stopSearch, useSearchStore } from "./search-store";

/**
 * Find in document for the active viewer tab: ⌘/Ctrl+F opens the find bar (with the selected
 * page text, if any), F3 / Shift+F3 step through hits, and the view follows the current hit.
 */
export function useFindInDocument(
  docId: string,
  isActive: boolean,
  pages: readonly PageInfo[],
  navigateTo: (to: DocPosition) => void,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const open = useSearchStore((s) => s.docs[docId]?.open ?? false);
  const query = useSearchStore((s) => s.docs[docId]?.query ?? "");
  const current = useSearchStore((s) => s.docs[docId]?.current ?? -1);
  const hit = useSearchStore((s) => {
    const d = s.docs[docId];
    return d && d.current >= 0 ? d.hits[d.current] : undefined;
  });

  useEffect(() => () => stopSearch(docId), [docId]);

  const openFind = useCallback(() => {
    const selected = selectedPdfText().replace(/\s+/g, " ").trim();
    openSearch(docId, selected && selected.length <= 200 ? selected : undefined);
    // Focus once the bar is mounted.
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [docId]);

  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (mod && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        openFind();
      } else if (e.key === "F3" || (mod && e.key.toLowerCase() === "g")) {
        e.preventDefault();
        if (!docSearch(docId).hits.length) openFind();
        else stepHit(docId, e.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, docId, openFind]);

  // Scroll to the current hit when it changes.
  const shownKey = useRef("");
  useEffect(() => {
    const key = `${query}#${String(current)}`;
    if (!hit || shownKey.current === key) return;
    shownKey.current = key;
    const info = pages[hit.pageIndex];
    const box = info && { view: info.view, rotation: info.rotation };
    const fraction = box && hit.at ? destFraction(box, hit.at.left, hit.at.top) : 0;
    navigateTo({ pageIndex: hit.pageIndex, fraction });
  }, [hit, query, current, pages, navigateTo]);

  const close = useCallback(() => closeSearch(docId), [docId]);

  return { open, inputRef, openFind, close };
}
