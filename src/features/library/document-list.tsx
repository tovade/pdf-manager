import { useVirtualizer } from "@tanstack/react-virtual";
import { TriangleAlertIcon } from "lucide-react";
import { memo, useMemo, useRef } from "react";

import type { Document } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useCategories } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useSelection } from "@/stores/selection";

import { InlineRename } from "./inline-rename";
import { listKeyHandler } from "./navigation";
import { FormatBadge, Thumbnail } from "./thumbnail";
import { clearSelectionOnBackground, useDocItem } from "./use-doc-item";

const ROW = 44;
const COLUMNS = "grid-cols-[minmax(0,1fr)_5rem_5rem] @xl:grid-cols-[minmax(0,1fr)_9rem_5rem_5rem_7rem]";

const DocumentRow = memo(function DocumentRow({
  doc,
  order,
  isTabStop,
  categoryName,
}: {
  doc: Document;
  order: readonly string[];
  isTabStop: boolean;
  categoryName: string;
}) {
  const { selected, isDragging, renaming, nameProps, itemProps } = useDocItem(doc, order, isTabStop);
  return (
    <div
      {...itemProps}
      className={cn(
        "grid h-full cursor-default items-center gap-3 rounded-md px-3 text-sm outline-none",
        COLUMNS,
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        selected ? "bg-selection" : "hover:bg-accent/60",
        isDragging && "opacity-40",
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Thumbnail doc={doc} width={96} className="h-8 w-6 shrink-0 rounded-sm border" />
        {renaming ? (
          <InlineRename doc={doc} className="min-w-0 flex-1" />
        ) : (
          <span
            {...nameProps}
            className={cn("truncate", selected && "font-medium text-selection-foreground")}
          >
            {doc.displayName}
          </span>
        )}
        <FormatBadge format={doc.format} className="shrink-0" />
        {doc.missing && (
          <span className="flex shrink-0 items-center gap-1 text-xs text-destructive">
            <TriangleAlertIcon className="size-3.5" aria-hidden /> {t("library.missing")}
          </span>
        )}
      </div>
      <span className="hidden truncate text-muted-foreground @xl:block">{categoryName}</span>
      <span className="text-right text-muted-foreground tabular-nums">
        {doc.format === "docx" && doc.pageCount === 0 ? "–" : doc.pageCount}
      </span>
      <span className="text-right text-muted-foreground tabular-nums">{formatBytes(doc.sizeBytes)}</span>
      <span className="hidden text-right text-muted-foreground tabular-nums @xl:block">
        {formatDate(doc.createdAt)}
      </span>
    </div>
  );
});

export const DocumentList = memo(function DocumentList({
  docs,
  order,
}: {
  docs: Document[];
  order: readonly string[];
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { data: categories } = useCategories();
  const names = useMemo(() => new Map(categories?.map((c) => [c.id, c.name])), [categories]);
  const orderSet = useMemo(() => new Set(order), [order]);
  const tabStopId = useSelection((s) => (s.anchor !== null && orderSet.has(s.anchor) ? s.anchor : order[0]));
  const virtualizer = useVirtualizer({
    count: docs.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW,
    overscan: 8,
    paddingStart: 4,
    paddingEnd: 8,
  });

  return (
    <div className="@container flex h-full min-h-0 flex-col">
      <div
        className={cn(
          "grid shrink-0 gap-3 border-b px-5 py-2 text-xs font-medium text-muted-foreground",
          COLUMNS,
        )}
        aria-hidden
      >
        <span>{t("library.columns.name")}</span>
        <span className="hidden @xl:block">{t("library.columns.category")}</span>
        <span className="text-right">{t("library.columns.pages")}</span>
        <span className="text-right">{t("library.columns.size")}</span>
        <span className="hidden text-right @xl:block">{t("library.columns.added")}</span>
      </div>
      <div
        ref={scrollRef}
        role="listbox"
        aria-multiselectable
        aria-label={t("library.pdfsLabel")}
        className="min-h-0 flex-1 overflow-y-auto px-2"
        onPointerDown={clearSelectionOnBackground}
        onKeyDown={listKeyHandler({
          order,
          cols: 1,
          pageItems: () => Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 0) / ROW) - 1),
          scrollToIndex: (i) => virtualizer.scrollToIndex(i, { align: "auto" }),
        })}
      >
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => {
            const doc = docs[item.index];
            if (!doc) return null;
            return (
              <div key={doc.id} className="absolute inset-x-0" style={{ top: item.start, height: ROW }}>
                <DocumentRow
                  doc={doc}
                  order={order}
                  isTabStop={doc.id === tabStopId}
                  categoryName={doc.categoryId ? (names.get(doc.categoryId) ?? "") : "—"}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});
