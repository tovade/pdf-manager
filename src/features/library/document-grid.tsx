import { useVirtualizer } from "@tanstack/react-virtual";
import { TriangleAlertIcon } from "lucide-react";
import { memo, useEffect, useMemo, useRef } from "react";

import { useElementSize } from "@/hooks/use-element-size";
import type { Document } from "@/lib/api";
import { countLabel } from "@/lib/document-format";
import { formatBytes } from "@/lib/format";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSelection } from "@/stores/selection";

import { InlineRename } from "./inline-rename";
import { listKeyHandler } from "./navigation";
import { FormatBadge, Thumbnail } from "./thumbnail";
import { snapThumbWidth } from "./thumbnail-url";
import { clearSelectionOnBackground, useDocItem } from "./use-doc-item";

const PAD = 28;
const GAP = 20;
const MIN_CARD = 136;
/** Height of the shelf ledge the pages stand on. */
const SHELF = 8;
/** Space under the ledge: gap, name and meta lines. */
const CAPTION = 56;
const ROW_GAP = 28;

function gridLayout(width: number) {
  const inner = Math.max(0, width - PAD * 2);
  const cols = Math.max(1, Math.floor((inner + GAP) / (MIN_CARD + GAP)));
  const cardWidth = cols > 0 ? (inner - GAP * (cols - 1)) / cols : inner;
  const pageHeight = Math.round((cardWidth * 4) / 3);
  const rowHeight = pageHeight + SHELF + CAPTION + ROW_GAP;
  return { cols, cardWidth, pageHeight, rowHeight };
}

const DocumentCard = memo(function DocumentCard({
  doc,
  order,
  isTabStop,
  thumbWidth,
  pageHeight,
}: {
  doc: Document;
  order: readonly string[];
  isTabStop: boolean;
  thumbWidth: number;
  pageHeight: number;
}) {
  const { selected, isDragging, renaming, nameProps, itemProps } = useDocItem(doc, order, isTabStop);
  return (
    <div
      {...itemProps}
      title={doc.displayName}
      className={cn(
        "group flex min-w-0 cursor-default flex-col rounded-sm outline-none",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background",
        isDragging && "opacity-40",
      )}
    >
      {/* The page stands on the ledge at its own shape, so slides read wide and A4 tall. */}
      <div className="flex items-end justify-center" style={{ height: pageHeight }}>
        <Thumbnail
          doc={doc}
          width={thumbWidth}
          fit="natural"
          className={cn(
            "shelf-page transition-transform duration-150 ease-out",
            selected
              ? "-translate-y-1 outline-2 outline-offset-2 outline-primary"
              : "group-hover:-translate-y-0.5",
          )}
        />
      </div>
      <div className="min-w-0" style={{ marginTop: SHELF + 10 }}>
        {renaming ? (
          <InlineRename doc={doc} />
        ) : (
          <p
            {...nameProps}
            className={cn(
              "-mx-1 truncate rounded-sm px-1 text-[13px] leading-5 font-medium",
              selected ? "bg-selection text-selection-foreground" : "group-hover:bg-accent",
            )}
          >
            {doc.displayName}
          </p>
        )}
        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {doc.missing ? (
            <span className="flex min-w-0 items-center gap-1 font-medium text-destructive">
              <TriangleAlertIcon className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{t("library.fileMissing")}</span>
            </span>
          ) : (
            <span className="truncate tabular-nums">
              {countLabel(doc)}, {formatBytes(doc.sizeBytes)}
            </span>
          )}
          <FormatBadge format={doc.format} className="ml-auto shrink-0" />
        </p>
      </div>
    </div>
  );
});

export const DocumentGrid = memo(function DocumentGrid({
  docs,
  order,
}: {
  docs: Document[];
  order: readonly string[];
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { width } = useElementSize(scrollRef);
  const { cols, cardWidth, pageHeight, rowHeight } = gridLayout(width);
  const rows = Math.ceil(docs.length / cols);
  const thumbWidth = snapThumbWidth(Math.round(cardWidth * (window.devicePixelRatio || 1)));
  // Compute the single roving tab stop once (O(1) via Set) instead of scanning `order` per card.
  const orderSet = useMemo(() => new Set(order), [order]);
  const tabStopId = useSelection((s) => (s.anchor !== null && orderSet.has(s.anchor) ? s.anchor : order[0]));

  const virtualizer = useVirtualizer({
    count: rows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 3,
    paddingStart: 24,
    paddingEnd: PAD,
  });
  useEffect(() => {
    virtualizer.measure();
  }, [virtualizer, rowHeight]);

  return (
    <div
      ref={scrollRef}
      role="listbox"
      aria-multiselectable
      aria-label={t("library.pdfsLabel")}
      className="h-full overflow-y-auto"
      onPointerDown={clearSelectionOnBackground}
      onKeyDown={listKeyHandler({
        order,
        cols,
        pageItems: () => cols * Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 0) / rowHeight)),
        scrollToIndex: (i) => virtualizer.scrollToIndex(Math.floor(i / cols), { align: "auto" }),
      })}
    >
      {width > 0 && (
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((row) => (
            <div
              key={row.key}
              className="absolute inset-x-0 grid"
              style={{
                top: row.start,
                height: rowHeight - ROW_GAP,
                paddingInline: PAD,
                columnGap: GAP,
                gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
              }}
            >
              <div
                aria-hidden
                className="shelf-ledge pointer-events-none absolute"
                style={{ top: pageHeight, height: SHELF, left: PAD - 14, right: PAD - 14 }}
              />
              {docs.slice(row.index * cols, row.index * cols + cols).map((doc) => (
                <DocumentCard
                  key={doc.id}
                  doc={doc}
                  order={order}
                  isTabStop={doc.id === tabStopId}
                  thumbWidth={thumbWidth}
                  pageHeight={pageHeight}
                />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
