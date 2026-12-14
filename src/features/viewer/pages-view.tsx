import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";

import { useElementSize } from "@/hooks/use-element-size";
import { t } from "@/lib/i18n";

import {
  anchorAt,
  clampZoom,
  CSS_PER_PT,
  fitZoom,
  maxPageWidth,
  PAGE_PADDING,
  pageAt,
  pageOffsets,
  scrollTopFor,
  type FitMode,
  type ScrollAnchor,
  wheelZoomFactor,
} from "./layout";
import { PageView } from "./page-view";
import type { PageInfo } from "./pdf";

/** Pages rendered beyond the visible ones in each direction. */
const OVERSCAN = 1;

export interface PagesViewApi {
  scrollToPage: (index: number) => void;
  /** Scrolls so `fraction` of the way down page `index` sits a third of the way down the view. */
  scrollToPoint: (index: number, fraction: number) => void;
  /** Moves keyboard focus to the scroll area (for arrow/PageUp/PageDown scrolling). */
  focus: () => void;
}

interface PagesViewProps {
  pdf: PDFDocumentProxy;
  pages: PageInfo[];
  zoom: number;
  fit: FitMode;
  /** Where to scroll on mount; later changes are ignored. */
  initial: { page: number; fraction: number };
  apiRef?: Ref<PagesViewApi>;
  /** Ctrl/⌘ + wheel zoom request (the anchor under the pointer is kept in place). */
  onZoomRequest: (zoom: number) => void;
  onEffectiveZoom: (zoom: number) => void;
  onPositionChange: (page: number, fraction: number) => void;
  /** Renders the overlay for a page (annotations). */
  renderOverlay?: (index: number, info: PageInfo, zoom: number) => ReactNode;
  /** Per-page form revision counters: only pages whose entry bumps re-render. */
  pageRevisions?: Readonly<Record<number, number>>;
}

export const PagesView = memo(function PagesView({
  pdf,
  pages,
  zoom: requestedZoom,
  fit,
  initial,
  apiRef,
  onZoomRequest,
  onEffectiveZoom,
  onPositionChange,
  renderOverlay,
  pageRevisions,
}: PagesViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { width, height } = useElementSize(scrollRef);
  const zoom = fit && width > 0 ? fitZoom(fit, pages, width, height) : requestedZoom;
  const { offsets, total } = useMemo(() => pageOffsets(pages, zoom), [pages, zoom]);
  const maxWidth = useMemo(() => maxPageWidth(pages), [pages]);
  const contentWidth = maxWidth * CSS_PER_PT * zoom + PAGE_PADDING * 2;

  const [range, setRange] = useState<[number, number]>([0, Math.min(pages.length - 1, 2)]);
  const anchorRef = useRef<ScrollAnchor>({ page: initial.page, fraction: initial.fraction, viewportY: 0 });
  const pendingAnchor = useRef<ScrollAnchor | null>(null);
  const lastZoom = useRef<number | null>(null);

  useEffect(() => onEffectiveZoom(zoom), [zoom, onEffectiveZoom]);

  const updateRange = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const top = el.scrollTop;
    const first = Math.max(0, pageAt(offsets, top) - OVERSCAN);
    const last = Math.min(pages.length - 1, pageAt(offsets, top + el.clientHeight) + OVERSCAN);
    setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
    anchorRef.current = anchorAt(pages, zoom, top, 0, offsets);
    // "Current page" = the one under a line 40% down the viewport.
    onPositionChange(pageAt(offsets, top + el.clientHeight * 0.4), anchorRef.current.fraction);
  }, [offsets, pages, zoom, onPositionChange]);

  // Keep the same content under the anchor when zoom changes (and restore on mount).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || width === 0) return;
    if (lastZoom.current !== zoom) {
      const anchor = pendingAnchor.current ?? anchorRef.current;
      const prevWidth = el.scrollWidth - el.clientWidth;
      const hFraction = prevWidth > 0 ? el.scrollLeft / prevWidth : 0.5;
      el.scrollTop = scrollTopFor(pages, zoom, anchor, offsets);
      el.scrollLeft = hFraction * (el.scrollWidth - el.clientWidth);
      pendingAnchor.current = null;
      lastZoom.current = zoom;
    }
    updateRange();
  }, [zoom, width, pages, offsets, updateRange]);

  // Wheel zoom keeps an unrounded running target: a touchpad pinch sends many tiny events,
  // often several before React re-renders, and each must build on the last one instead of
  // being rounded away. The target resets when the zoom changes some other way.
  const zoomTarget = useRef(zoom);
  const lastRequested = useRef(zoom);
  useEffect(() => {
    if (zoom === lastRequested.current) return;
    zoomTarget.current = zoom;
    lastRequested.current = zoom;
  }, [zoom]);

  // A pinch arrives as ctrl+wheel without Ctrl being pressed; track the real key to tell them apart.
  const ctrlHeld = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Control") ctrlHeld.current = e.type === "keydown";
    };
    const onBlur = () => {
      ctrlHeld.current = false;
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // Ctrl/⌘ + wheel and touchpad pinch zoom around the pointer.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const pinch = e.ctrlKey && !ctrlHeld.current;
      zoomTarget.current = clampZoom(zoomTarget.current * wheelZoomFactor(e.deltaY, e.deltaMode, pinch));
      const next = Math.round(zoomTarget.current * 100) / 100;
      if (next === lastRequested.current) return;
      const rect = el.getBoundingClientRect();
      pendingAnchor.current = anchorAt(pages, zoom, el.scrollTop, e.clientY - rect.top, offsets);
      lastRequested.current = next;
      onZoomRequest(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [pages, zoom, offsets, onZoomRequest]);

  useImperativeHandle(
    apiRef,
    () => ({
      scrollToPage: (index: number) => {
        const el = scrollRef.current;
        const top = offsets[Math.max(0, Math.min(pages.length - 1, index))];
        if (el && top !== undefined) el.scrollTo({ top: top - PAGE_PADDING / 2, behavior: "instant" });
      },
      scrollToPoint: (index: number, fraction: number) => {
        const el = scrollRef.current;
        if (!el) return;
        const page = Math.max(0, Math.min(pages.length - 1, index));
        const top = scrollTopFor(pages, zoom, { page, fraction, viewportY: el.clientHeight / 3 }, offsets);
        el.scrollTo({ top, behavior: "instant" });
      },
      focus: () => scrollRef.current?.focus({ preventScroll: true }),
    }),
    [offsets, pages, zoom],
  );

  const items: ReactNode[] = [];
  for (let i = range[0]; i <= range[1]; i++) {
    const info = pages[i];
    const top = offsets[i];
    if (!info || top === undefined) continue;
    items.push(
      <div key={i} className="absolute inset-x-0" style={{ top }}>
        <PageView
          pdf={pdf}
          index={i}
          info={info}
          zoom={zoom}
          renderKey={pageRevisions?.[i] ?? 0}
          renderOverlay={renderOverlay}
        />
      </div>,
    );
  }

  return (
    <div
      ref={scrollRef}
      tabIndex={0}
      role="region"
      aria-label={t("viewer.documentPages")}
      onScroll={updateRange}
      className="h-full overflow-auto bg-canvas outline-none [overflow-anchor:none] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <div className="relative mx-auto" style={{ height: total, width: contentWidth, minWidth: "100%" }}>
        {items}
      </div>
    </div>
  );
});
