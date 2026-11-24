import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useEffect, useRef } from "react";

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
          "block overflow-hidden rounded-sm bg-white shadow-sm ring-1 ring-black/10 transition-shadow",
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

  return (
    <nav
      ref={scrollRef}
      aria-label={t("viewer.pagesNav")}
      className="h-full w-40 shrink-0 overflow-y-auto border-r bg-sidebar px-2"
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
