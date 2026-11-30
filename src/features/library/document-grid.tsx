import { useVirtualizer } from "@tanstack/react-virtual";
import { TriangleAlertIcon } from "lucide-react";
import { memo, useEffect, useRef } from "react";

import { useElementSize } from "@/hooks/use-element-size";
import type { Document } from "@/lib/api";
import { countLabel } from "@/lib/document-format";
import { formatBytes } from "@/lib/format";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { InlineRename } from "./inline-rename";
import { listKeyHandler } from "./navigation";
import { FormatBadge, Thumbnail } from "./thumbnail";
import { clearSelectionOnBackground, useDocItem } from "./use-doc-item";

const PAD = 16;
const GAP = 12;
const MIN_CARD = 150;
const CAPTION = 48;

function gridLayout(width: number) {
  const inner = Math.max(0, width - PAD * 2);
  const cols = Math.max(1, Math.floor((inner + GAP) / (MIN_CARD + GAP)));
  const cardWidth = cols > 0 ? (inner - GAP * (cols - 1)) / cols : inner;
  const rowHeight = Math.round((cardWidth * 4) / 3 + CAPTION + GAP);
  return { cols, cardWidth, rowHeight };
}

const DocumentCard = memo(function DocumentCard({
  doc,
  order,
  thumbWidth,
}: {
  doc: Document;
  order: readonly string[];
  thumbWidth: number;
}) {
  const { selected, isDragging, renaming, nameProps, itemProps } = useDocItem(doc, order);
  return (
    <div
      {...itemProps}
      title={doc.displayName}
      className={cn(
        "group flex min-w-0 cursor-default flex-col rounded-lg p-1.5 outline-none",
        "focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "bg-selection" : "hover:bg-accent/60",
        isDragging && "opacity-40",
      )}
    >
      <div
        className={cn(
          "relative aspect-[3/4] overflow-hidden rounded-md border bg-white shadow-xs",
          selected && "border-primary/60 ring-1 ring-primary/40",
        )}
      >
        <Thumbnail doc={doc} width={thumbWidth} className="size-full" />
        <FormatBadge format={doc.format} className="absolute top-1.5 right-1.5" />
        {doc.missing && (
          <span className="absolute inset-x-1.5 bottom-1.5 flex items-center gap-1 rounded bg-destructive px-1.5 py-0.5 text-[11px] font-medium text-destructive-foreground">
            <TriangleAlertIcon className="size-3" aria-hidden /> {t("library.fileMissing")}
          </span>
        )}
      </div>
      <div className="mt-1.5 min-w-0 px-0.5">
        {renaming ? (
          <InlineRename doc={doc} />
        ) : (
          <p
            {...nameProps}
            className={cn(
              "truncate text-[13px] leading-5",
              selected && "font-medium text-selection-foreground",
            )}
          >
            {doc.displayName}
          </p>
        )}
        <p className="truncate text-[11px] text-muted-foreground">
          {countLabel(doc)} · {formatBytes(doc.sizeBytes)}
        </p>
      </div>
    </div>
  );
});

export function DocumentGrid({ docs, order }: { docs: Document[]; order: readonly string[] }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { width } = useElementSize(scrollRef);
  const { cols, cardWidth, rowHeight } = gridLayout(width);
  const rows = Math.ceil(docs.length / cols);
  const thumbWidth = Math.round(cardWidth * (window.devicePixelRatio || 1));

  const virtualizer = useVirtualizer({
    count: rows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 3,
    paddingStart: PAD,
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
                height: rowHeight - GAP,
                paddingInline: PAD,
                gap: GAP,
                gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
              }}
            >
              {docs.slice(row.index * cols, row.index * cols + cols).map((doc) => (
                <DocumentCard key={doc.id} doc={doc} order={order} thumbWidth={thumbWidth} />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
