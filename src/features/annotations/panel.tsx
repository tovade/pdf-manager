import {
  ArrowUpRightIcon,
  CircleIcon,
  FilterIcon,
  HighlighterIcon,
  MinusIcon,
  PenLineIcon,
  SquareIcon,
  StickyNoteIcon,
  Trash2Icon,
  TypeIcon,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { PageInfo } from "@/features/viewer/pdf";
import type { Annotation } from "@/lib/api";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { annotationText, groupByPage, KIND_ORDER } from "./list";
import type { Kind } from "./shapes";
import { NO_SELECTION, useAnnotationStore, useAnnotationUi } from "./store";

const ICONS: Record<Kind, LucideIcon> = {
  pen: PenLineIcon,
  highlighter: HighlighterIcon,
  text: TypeIcon,
  note: StickyNoteIcon,
  rect: SquareIcon,
  ellipse: CircleIcon,
  line: MinusIcon,
  arrow: ArrowUpRightIcon,
};

const colorOf = (a: Annotation) =>
  a.payload.kind === "rect" || a.payload.kind === "ellipse" ? a.payload.stroke : a.payload.color;

/**
 * Sidebar listing every annotation in the document, grouped by page: click to jump to it
 * (and select it), filter by type, delete.
 */
export function AnnotationsPanel({
  docId,
  pages,
  onJump,
}: {
  docId: string;
  pages: readonly PageInfo[];
  onJump: (annotation: Annotation) => void;
}) {
  const items = useAnnotationStore((s) => s.docs[docId]?.items);
  const selected = useAnnotationUi((s) => (s.docId === docId ? s.selected : NO_SELECTION));
  const [filter, setFilter] = useState<Kind | null>(null);

  const all = useMemo(() => Object.values(items ?? {}), [items]);
  const groups = useMemo(
    () =>
      groupByPage(
        all,
        (i) => {
          const info = pages[i];
          return info ? { view: info.view, rotation: info.rotation } : null;
        },
        filter,
      ),
    [all, pages, filter],
  );
  const present = KIND_ORDER.filter((k) => all.some((a) => a.payload.kind === k));

  const remove = (a: Annotation) => {
    useAnnotationStore.getState().commit(docId, [{ id: a.id, before: a, after: null }]);
    const ui = useAnnotationUi.getState();
    if (ui.selected.includes(a.id))
      ui.select(
        docId,
        ui.selected.filter((id) => id !== a.id),
      );
  };

  return (
    <aside
      aria-label={t("annotations.panel.title")}
      className="flex h-full w-64 max-w-full shrink-0 flex-col border-l bg-sidebar"
    >
      <div className="flex h-10 shrink-0 items-center gap-1 border-b px-3">
        <h2 className="text-sm font-medium">{t("annotations.panel.title")}</h2>
        <span className="text-xs text-muted-foreground tabular-nums">
          {t("annotations.panel.count", { count: all.length })}
        </span>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className={cn("ml-auto", filter && "bg-selection text-selection-foreground")}
                  aria-label={t("annotations.panel.filter")}
                  disabled={!all.length}
                >
                  <FilterIcon />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{t("annotations.panel.filter")}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuRadioGroup
              value={filter ?? "all"}
              onValueChange={(v) => setFilter(v === "all" ? null : (v as Kind))}
            >
              <DropdownMenuRadioItem value="all">{t("annotations.panel.allTypes")}</DropdownMenuRadioItem>
              <DropdownMenuSeparator />
              {(filter && !present.includes(filter) ? [...present, filter] : present).map((k) => {
                const Icon = ICONS[k];
                return (
                  <DropdownMenuRadioItem key={k} value={k}>
                    <Icon /> {t(`annotations.kinds.${k}`)}
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {!groups.length && (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            {all.length ? t("annotations.panel.noMatches") : t("annotations.panel.empty")}
          </p>
        )}
        {groups.map((g) => (
          <section key={g.pageIndex} aria-labelledby={`${docId}-ann-page-${String(g.pageIndex)}`}>
            <h3
              id={`${docId}-ann-page-${String(g.pageIndex)}`}
              className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground"
            >
              {t("annotations.panel.page", { number: g.pageIndex + 1 })}
            </h3>
            <ul className="space-y-0.5">
              {g.items.map((a) => {
                const kind = a.payload.kind;
                const Icon = ICONS[kind];
                const label = t(`annotations.kinds.${kind}`);
                const text = annotationText(a);
                const isSelected = selected.includes(a.id);
                return (
                  <li
                    key={a.id}
                    className={cn(
                      "group flex items-start gap-1 rounded-md pr-1 hover:bg-accent",
                      isSelected && "bg-selection text-selection-foreground hover:bg-selection",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onJump(a)}
                      aria-current={isSelected ? "true" : undefined}
                      aria-label={t("annotations.panel.goTo", {
                        kind: label,
                        number: a.pageIndex + 1,
                      })}
                      className="flex min-w-0 flex-1 items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Icon className="mt-0.5 size-4 shrink-0" style={{ color: colorOf(a) }} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{label}</span>
                        {text !== null && (
                          <span
                            className={cn(
                              "line-clamp-3 text-xs break-words whitespace-pre-wrap",
                              !isSelected && "text-muted-foreground",
                              !text && "italic",
                            )}
                          >
                            {text || t("annotations.emptyNote")}
                          </span>
                        )}
                      </span>
                    </button>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="mt-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
                          aria-label={t("annotations.panel.delete", { kind: label })}
                          onClick={() => remove(a)}
                        >
                          <Trash2Icon />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{t("annotations.panel.delete", { kind: label })}</TooltipContent>
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}
