import { CopyIcon, CornerDownRightIcon, ExternalLinkIcon } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { memo, useMemo, type KeyboardEvent } from "react";
import { toast } from "sonner";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { userRectToDisplay } from "@/features/annotations/geometry";
import { useToolStore } from "@/features/annotations/store";
import { CSS_PER_PT } from "@/features/viewer/layout";
import type { PageInfo } from "@/features/viewer/pdf";
import { t } from "@/lib/i18n";

import { copyLink, openLink } from "./actions";
import { overlaps, useAutoLinks } from "./auto-links";
import { linkLabel, type PageLink } from "./links";
import { resolveTarget, usePageLinks, type DocPosition } from "./use-page-links";

interface LinkLayerProps {
  docId: string;
  pdf: PDFDocumentProxy;
  pages: readonly PageInfo[];
  pageIndex: number;
  info: PageInfo;
  zoom: number;
  onNavigate: (to: DocPosition) => void;
}

/**
 * Clickable areas over the page's links — the PDF's own and addresses written in its text —
 * (select tool only; drawing tools draw over them).
 * Web/mail links open in the system's default app; internal links scroll the viewer.
 * Right-click offers open/copy.
 */
export const LinkLayer = memo(function LinkLayer({
  docId,
  pdf,
  pages,
  pageIndex,
  info,
  zoom,
  onNavigate,
}: LinkLayerProps) {
  const pdfLinks = usePageLinks(pdf, pageIndex, info);
  const autoLinks = useAutoLinks(docId, pageIndex);
  // The PDF's own links win where an address in the text is already a link.
  const links = useMemo(
    () => [...pdfLinks, ...autoLinks.filter((a) => !pdfLinks.some((l) => overlaps(l.rect, a.rect)))],
    [pdfLinks, autoLinks],
  );
  const selectTool = useToolStore((s) => s.tool === "select");
  if (!links.length || !selectTool) return null;
  const scale = CSS_PER_PT * zoom;

  return (
    <div
      className="pointer-events-none absolute inset-0"
      role="group"
      aria-label={t("links.layer", { number: pageIndex + 1 })}
    >
      {links.map((link) => (
        <LinkArea
          key={link.id}
          link={link}
          scale={scale}
          follow={() => {
            if (link.target.kind === "url") void openLink(link.target.url);
            else
              void resolveTarget(pdf, pages, link.target, pageIndex).then((to) => {
                if (to) onNavigate(to);
                else toast.error(t("links.brokenDestination"));
              });
          }}
        />
      ))}
    </div>
  );
});

function LinkArea({ link, scale, follow }: { link: PageLink; scale: number; follow: () => void }) {
  const d = useMemo(() => {
    const [x0, y0, x1, y1] = link.rect;
    return userRectToDisplay(link.box, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }, [link]);
  const url = link.target.kind === "url" ? link.target.url : null;
  const label = url ? linkLabel(url) : t("links.internal");
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    follow();
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <span
          role="link"
          tabIndex={0}
          aria-label={label}
          title={label}
          onClick={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            follow();
          }}
          onKeyDown={onKeyDown}
          className="pointer-events-auto absolute cursor-pointer rounded-[2px] outline-none hover:bg-sky-500/15 focus-visible:ring-2 focus-visible:ring-sky-500"
          style={{ left: d.x * scale, top: d.y * scale, width: d.width * scale, height: d.height * scale }}
        />
      </ContextMenuTrigger>
      <ContextMenuContent>
        {url ? (
          <>
            <ContextMenuItem onSelect={follow}>
              <ExternalLinkIcon />
              {t("links.open")}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => void copyLink(url)}>
              <CopyIcon />
              {url.toLowerCase().startsWith("mailto:") ? t("links.copyEmail") : t("links.copy")}
            </ContextMenuItem>
          </>
        ) : (
          <ContextMenuItem onSelect={follow}>
            <CornerDownRightIcon />
            {t("links.goTo")}
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
