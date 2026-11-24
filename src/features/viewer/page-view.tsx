import { AnnotationMode, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";

import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { CSS_PER_PT, outputScale } from "./layout";
import type { PageInfo } from "./pdf";

/** Delay before re-rendering after a zoom change (the old bitmap is stretched meanwhile). */
const RERENDER_DELAY_MS = 120;

interface PageViewProps {
  pdf: PDFDocumentProxy;
  index: number;
  info: PageInfo;
  zoom: number;
  /** Changes when form values change, so the page is re-rendered to show them. */
  renderKey?: string;
  /** Overlay content (annotations), positioned over the page. */
  children?: ReactNode;
}

/**
 * One page: a white box of the exact displayed size with a canvas rendered at device
 * resolution. A new render replaces the canvas only when finished, so zooming never flashes.
 */
export const PageView = memo(function PageView({
  pdf,
  index,
  info,
  zoom,
  renderKey,
  children,
}: PageViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const renderedZoom = useRef<number | null>(null);
  const [error, setError] = useState(false);
  const cssW = info.width * CSS_PER_PT * zoom;
  const cssH = info.height * CSS_PER_PT * zoom;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // Read through a function so TS doesn't narrow the flag across awaits; cleanup flips it.
    const run = { cancelled: false };
    const isCancelled = () => run.cancelled;
    let task: RenderTask | null = null;

    const render = async () => {
      const page = await pdf.getPage(index + 1);
      if (isCancelled()) return;
      const scale = outputScale(cssW, cssH, window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale: CSS_PER_PT * zoom * scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.className = "absolute inset-0 size-full";
      canvas.setAttribute("aria-hidden", "true");
      // Form fields are drawn with the values in pdf.annotationStorage (see forms/storage.ts).
      task = page.render({ canvas, viewport, annotationMode: AnnotationMode.ENABLE_STORAGE });
      await task.promise;
      if (isCancelled()) return;
      host.querySelector("canvas")?.remove();
      host.prepend(canvas);
      renderedZoom.current = zoom;
      setError(false);
    };

    // First render immediately; re-renders (zoom changes) after a short pause.
    const delay = renderedZoom.current === null ? 0 : RERENDER_DELAY_MS;
    const timer = window.setTimeout(() => {
      render().catch((e: unknown) => {
        const name = e instanceof Error ? e.name : "";
        if (!isCancelled() && name !== "RenderingCancelledException") setError(true);
      });
    }, delay);

    return () => {
      run.cancelled = true;
      window.clearTimeout(timer);
      task?.cancel();
    };
  }, [pdf, index, zoom, cssW, cssH, renderKey]);

  // Free the page's decoded resources when it scrolls out of the virtual window.
  useEffect(
    () => () => {
      void pdf.getPage(index + 1).then((p) => p.cleanup());
    },
    [pdf, index],
  );

  return (
    <div
      ref={hostRef}
      data-page-index={index}
      role="group"
      aria-label={t("viewer.page", { number: index + 1 })}
      className={cn("relative mx-auto overflow-hidden bg-white shadow-md ring-1 ring-black/5")}
      style={{ width: cssW, height: cssH }}
    >
      {error && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-neutral-500">
          {t("viewer.pageRenderFailed")}
        </div>
      )}
      {children}
    </div>
  );
});
