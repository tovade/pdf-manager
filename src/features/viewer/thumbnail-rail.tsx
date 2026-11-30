import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useEffect, useRef, type KeyboardEvent } from "react";

import { thumbnailUrl } from "@/features/library/thumbnail-url";
import type { Document } from "@/lib/api";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import type { PageInfo } from "./pdf";

const THUMB_W = 112;
const LABEL_H = 22;
const ITEM_GAP = 12;

const RailItem = memo(function RailItem({
  doc,
  index,
  info,
  current,
  onSelect,
}: {
  doc: Document;
  index: number;
  info: PageInfo;
  current: boolean;
  onSelect: (index: number) => void;
}) {
  const h = (THUMB_W * info.height) / info.width;
  return (
    <button
      type="button"
      onClick={() => onSelect(index)}
      aria-label={t("viewer.page", { number: index + 1 })}
      aria-current={current ? "page" : undefined}
      className="group flex w-full flex-col items-center gap-1 rounded-md py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        className={cn(
          "pdf-page block overflow-hidden rounded-sm bg-white shadow-sm ring-1 ring-black/10 transition-shadow",
          current ? "ring-2 ring-primary" : "group-hover:ring-primary/50",
        )}
        style={{ width: THUMB_W, height: h }}
      >
        <img
          src={thumbnailUrl(doc, index, 240)}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="size-full object-contain"
        />
      </span>
      <span
        aria-hidden
        className={cn(
          "rounded px-1.5 text-[11px] tabular-nums",
          current ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground",
        )}
      >
        {index + 1}
      </span>
    </button>
  );
});

export function ThumbnailRail({
  doc,
  pages,
  current,
  onSelect,
}: {
  doc: Document;
  pages: PageInfo[];
  current: number;
  onSelect: (index: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: pages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => {
      const p = pages[i];
      return (p ? (THUMB_W * p.height) / p.width : THUMB_W * 1.3) + LABEL_H + ITEM_GAP;
    },
    overscan: 4,
    paddingStart: 8,
    paddingEnd: 8,
  });

  // Keep the current page visible in the rail as the document scrolls.
  useEffect(() => {
    virtualizer.scrollToIndex(current, { align: "auto" });
  }, [current, virtualizer]);

  // The page last asked for with the keyboard, so repeated presses step on from it even
  // when the document can't scroll far enough to make it `current` (short last pages).
  const target = useRef(current);
  useEffect(() => {
    target.current = current;
  }, [current]);

  // Up/Down move between pages (Home/End: first/last) instead of scrolling the rail.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    let next: number;
    if (e.key === "ArrowDown") next = target.current + 1;
    else if (e.key === "ArrowUp") next = target.current - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = pages.length - 1;
    else return;
    e.preventDefault();
    next = Math.max(0, Math.min(pages.length - 1, next));
    target.current = next;
    // Keep focus on the rail itself: the focused thumbnail may be virtualized away.
    scrollRef.current?.focus({ preventScroll: true });
    onSelect(next);
  };

  return (
    <nav
      ref={scrollRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      aria-label={t("viewer.pagesNav")}
      aria-keyshortcuts="ArrowUp ArrowDown Home End"
      className="h-full w-40 shrink-0 overflow-y-auto border-r bg-sidebar px-2 outline-none"
    >
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const info = pages[item.index];
          if (!info) return null;
          return (
            <div key={item.key} className="absolute inset-x-0" style={{ top: item.start }}>
              <RailItem
                doc={doc}
                index={item.index}
                info={info}
                current={item.index === current}
                onSelect={onSelect}
              />
            </div>
          );
        })}
      </div>
    </nav>
  );
}
