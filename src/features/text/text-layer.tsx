import { CopyIcon, SearchIcon } from "lucide-react";
import { TextLayer, type PDFDocumentProxy } from "pdfjs-dist";
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { displayBounds, hitTest } from "@/features/annotations/shapes";
import { displayToUser, type PageBox } from "@/features/annotations/geometry";
import { useAnnotationStore, useAnnotationUi, useToolStore } from "@/features/annotations/store";
import { formatCombo } from "@/features/shortcuts/keys";
import { CSS_PER_PT } from "@/features/viewer/layout";
import type { PageInfo } from "@/features/viewer/pdf";
import { t } from "@/lib/i18n";
import { isMac } from "@/stores/selection";

import { copyText, installCopyHandler, selectedPdfText } from "./clipboard";
import { openSearch, useSearchStore, type SearchHit } from "./search-store";
import { autoLinkKey, linksFromTextLayer, useAutoLinkStore } from "@/features/links/auto-links";

import { trackTextLayer } from "./selection";
import { pageText } from "./text-content";

/** Delay before re-laying out the text after a zoom change (matches the page re-render). */
const RELAYOUT_DELAY_MS = 120;
/** Pick-up distance around annotations, in CSS px (a bit more than the annotation layer's). */
const ANNOTATION_MARGIN_PX = 8;

interface TextLayerViewProps {
  docId: string;
  pdf: PDFDocumentProxy;
  pageIndex: number;
  info: PageInfo;
  zoom: number;
}

interface Rendered {
  divs: HTMLElement[];
  strs: string[];
}

/**
 * The page's text as invisible, selectable spans laid over the page (pdf.js text layer),
 * so text can be selected and copied — including the words OCR added to scans. Search
 * hits are highlighted here too. Active with the select tool; where an annotation is under
 * the pointer, clicks go to the annotation instead.
 */
export const TextLayerView = memo(function TextLayerView({
  docId,
  pdf,
  pageIndex,
  info,
  zoom,
}: TextLayerViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const selectTool = useToolStore((s) => s.tool === "select");
  const hasPageAnnotations = useAnnotationStore((s) => (s.docs[docId]?.byPage[pageIndex]?.length ?? 0) > 0);
  const [rendered, setRendered] = useState<Rendered | null>(null);
  const [menuText, setMenuText] = useState("");
  const laidOutZoom = useRef<number | null>(null);
  const untrack = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      untrack.current?.();
      untrack.current = null;
      useAutoLinkStore.getState().set(autoLinkKey(docId, pageIndex), null);
    },
    [docId, pageIndex],
  );
  const scale = CSS_PER_PT * zoom;
  const box = useMemo<PageBox>(() => ({ view: info.view, rotation: info.rotation }), [info]);

  // Lay out the text (again after zoom changes, once zooming settles).
  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    let layer: TextLayer | null = null;
    // Read through a function so TS doesn't narrow the flag across awaits; cleanup flips it.
    const state = { cancelled: false };
    const isCancelled = () => state.cancelled;
    const run = async () => {
      const [{ content, page: text }, page] = await Promise.all([
        pageText(pdf, pageIndex),
        pdf.getPage(pageIndex + 1),
      ]);
      if (isCancelled()) return;
      const viewport = page.getViewport({ scale: CSS_PER_PT * zoom });
      const next = document.createElement("div");
      next.className = "pdf-text-content";
      layer = new TextLayer({ textContentSource: content, container: next, viewport });
      await layer.render();
      if (isCancelled()) return;
      const end = document.createElement("div");
      end.className = "endOfContent";
      next.append(end);
      container.replaceChildren(next);
      untrack.current?.();
      untrack.current = trackTextLayer(container, next, end);
      // Addresses written as plain text become links too (measured before any highlights).
      useAutoLinkStore
        .getState()
        .set(
          autoLinkKey(docId, pageIndex),
          linksFromTextLayer(text, layer.textDivs, container, pageIndex, box),
        );
      laidOutZoom.current = zoom;
      setRendered({ divs: layer.textDivs, strs: layer.textContentItemsStr });
    };
    const delay = laidOutZoom.current === null ? 0 : RELAYOUT_DELAY_MS;
    const timer = window.setTimeout(() => {
      run().catch((error: unknown) => {
        const name = error instanceof Error ? error.name : "";
        if (!isCancelled() && name !== "AbortException")
          console.warn("Couldn't lay out the page text", error);
      });
    }, delay);
    return () => {
      state.cancelled = true;
      window.clearTimeout(timer);
      layer?.cancel();
    };
  }, [docId, pdf, pageIndex, zoom, box]);

  useSearchHighlights(docId, pageIndex, rendered);

  // Annotations win over text: while the pointer is over one (or a selected one's handles),
  // the text lets clicks through to the annotation layer underneath. Only listen on pages
  // that actually have annotations.
  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    if (!selectTool || !hasPageAnnotations) {
      container.removeAttribute("data-pass-through");
      return;
    }
    const onMove = (e: PointerEvent) => {
      if (e.buttons !== 0) return; // don't switch in the middle of a selection or drag
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
      const items = useAnnotationStore.getState().docs[docId]?.byPage[pageIndex];
      if (!items?.length) {
        container.removeAttribute("data-pass-through");
        return;
      }
      const p = displayToUser(box, [x / scale, y / scale]);
      const ui = useAnnotationUi.getState();
      const selected = ui.docId === docId ? ui.selected : [];
      const margin = ANNOTATION_MARGIN_PX / scale;
      const overAnnotation = items.some((a) => {
        if (hitTest(a.payload, box, p, margin)) return true;
        if (!selected.includes(a.id)) return false;
        const b = displayBounds(a.payload, box);
        const dx = x / scale;
        const dy = y / scale;
        return (
          dx >= b.x - margin &&
          dx <= b.x + b.width + margin &&
          dy >= b.y - margin &&
          dy <= b.y + b.height + margin
        );
      });
      container.toggleAttribute("data-pass-through", overAnnotation);
    };
    window.addEventListener("pointermove", onMove);
    return () => {
      window.removeEventListener("pointermove", onMove);
      container.removeAttribute("data-pass-through");
    };
  }, [docId, pageIndex, box, scale, selectTool, hasPageAnnotations]);

  // Starting a text selection drops the annotation selection, like clicking the page.
  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const ui = useAnnotationUi.getState();
      if (ui.docId === docId && ui.selected.length) ui.select(docId, []);
    };
    container.addEventListener("pointerdown", onDown);
    return () => container.removeEventListener("pointerdown", onDown);
  }, [docId]);

  useEffect(installCopyHandler, []);

  const copyCombo = formatCombo(["mod", "C"], isMac);
  return (
    <ContextMenu onOpenChange={(open) => open || setMenuText("")}>
      <ContextMenuTrigger
        asChild
        onContextMenu={(e) => {
          const text = selectedPdfText();
          // No selection: no menu (and no browser menu either).
          if (!text) {
            e.preventDefault();
            return;
          }
          setMenuText(text);
        }}
      >
        <div
          ref={ref}
          className="pdf-text-layer"
          data-active={selectTool || undefined}
          style={{ "--scale-factor": scale } as CSSProperties}
          aria-label={t("text.layer", { number: pageIndex + 1 })}
        />
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => void copyText(menuText)}>
          <CopyIcon />
          {t("text.copy")}
          <ContextMenuShortcut>{copyCombo}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => openSearch(docId, menuText.replace(/\s+/g, " ").trim().slice(0, 200))}
        >
          <SearchIcon />
          {t("text.findSelection")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
});

/** Wraps the search hits on this page in highlight spans (the current one stands out). */
function useSearchHighlights(docId: string, pageIndex: number, rendered: Rendered | null) {
  const hitIndices = useSearchStore((s) => s.docs[docId]?.hitsByPage.get(pageIndex));
  const activeHitIndex = useSearchStore((s) => {
    const d = s.docs[docId];
    if (!d || d.current < 0) return -1;
    return d.hits[d.current]?.pageIndex === pageIndex ? d.current : -1;
  });
  useEffect(() => {
    if (!rendered || !hitIndices?.length) return;
    const allHits = useSearchStore.getState().docs[docId]?.hits ?? [];
    const hits: { hit: SearchHit; current: boolean }[] = [];
    for (const idx of hitIndices) {
      const hit = allHits[idx];
      if (hit) hits.push({ hit, current: idx === activeHitIndex });
    }
    if (!hits.length) return;
    const touched = highlight(rendered, hits);
    return () => {
      for (const i of touched) {
        const div = rendered.divs[i];
        if (div) div.textContent = rendered.strs[i] ?? "";
      }
    };
  }, [docId, rendered, hitIndices, activeHitIndex]);
}

function highlight(rendered: Rendered, hits: { hit: SearchHit; current: boolean }[]): Set<number> {
  // Ranges per run, in order, so each run's text can be split once.
  const byRun = new Map<number, { from: number; to: number; current: boolean }[]>();
  for (const { hit, current } of hits)
    for (const r of hit.ranges) {
      const list = byRun.get(r.run) ?? [];
      list.push({ from: r.from, to: r.to, current });
      byRun.set(r.run, list);
    }
  for (const [run, ranges] of byRun) {
    const div = rendered.divs[run];
    const str = rendered.strs[run];
    if (!div || str === undefined) continue;
    ranges.sort((a, b) => a.from - b.from);
    const parts: Node[] = [];
    let at = 0;
    for (const r of ranges) {
      if (r.from < at) continue; // overlapping hits: keep the first
      if (r.from > at) parts.push(document.createTextNode(str.slice(at, r.from)));
      const mark = document.createElement("span");
      mark.className = r.current ? "highlight selected" : "highlight";
      mark.textContent = str.slice(r.from, r.to);
      parts.push(mark);
      at = r.to;
    }
    if (at < str.length) parts.push(document.createTextNode(str.slice(at)));
    div.replaceChildren(...parts);
  }
  return new Set(byRun.keys());
}
