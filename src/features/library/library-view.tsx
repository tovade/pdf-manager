import {
  FileDownIcon,
  FolderOpenIcon,
  KeyboardIcon,
  LayoutGridIcon,
  ListIcon,
  PlusIcon,
  SearchIcon,
  SearchXIcon,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef } from "react";

import { ThemeToggle } from "@/components/theme";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { pickAndOpenExternal } from "@/features/external/external";
import { LabelWithShortcut } from "@/features/shortcuts/shortcut-keys";
import { SHORTCUTS } from "@/features/shortcuts/shortcuts";
import { openShortcuts } from "@/features/shortcuts/store";
import { t } from "@/lib/i18n";
import { useCategories } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { isMac, useSelection } from "@/stores/selection";
import { useUi, type ViewMode } from "@/stores/ui";

import { DocumentContextMenu } from "./document-context-menu";
import { DocumentGrid } from "./document-grid";
import { DocumentList } from "./document-list";
import { EmptyState } from "./empty-state";
import { useImport } from "./import";
import { LibraryDialogs } from "./library-dialogs";
import { useOsDrag } from "./os-drop";
import { SidebarToggle } from "./sidebar-toggle";
import { useLibraryShortcuts } from "./use-library-shortcuts";
import { useVisibleDocuments } from "./visible-documents";

function useViewInfo() {
  const view = useUi((s) => s.view);
  const { data: categories } = useCategories();
  if (view.kind === "all") return { title: t("library.allPdfs"), categoryId: null };
  if (view.kind === "uncategorized") return { title: t("library.uncategorized"), categoryId: null };
  return {
    title: categories?.find((c) => c.id === view.id)?.name ?? t("library.category"),
    categoryId: view.id,
  };
}

function DropOverlay({ title }: { title: string }) {
  const { active, pdfCount, target } = useOsDrag();
  // Only show over the main area (sidebar targets highlight themselves).
  if (!active || target !== undefined) return null;
  return (
    <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-drop backdrop-blur-[1px]">
      <div className="flex flex-col items-center gap-2 rounded-lg bg-background/90 px-6 py-4 text-center shadow">
        <FileDownIcon className="size-7 text-primary" aria-hidden />
        <p className="text-sm font-medium">
          {pdfCount > 0 ? t("library.dropToImport", { title }) : t("library.onlyPdfs")}
        </p>
      </div>
    </div>
  );
}

function LibrarySkeleton() {
  return (
    <div
      className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 p-4"
      aria-busy
      aria-label={t("common.loading")}
    >
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className="space-y-2 p-1.5">
          <Skeleton className="aspect-[3/4] w-full" />
          <Skeleton className="h-3.5 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

function DocumentCount({ total }: { total: number }) {
  const selectedCount = useSelection((s) => s.selected.size);
  if (total === 0) return null;
  return (
    <span
      className="hidden text-[13px] whitespace-nowrap text-muted-foreground tabular-nums sm:inline"
      aria-live="polite"
    >
      {selectedCount > 0
        ? t("library.selectedOf", { selected: selectedCount, total })
        : t("common.documents", { count: total })}
    </span>
  );
}

export function LibraryView() {
  const { title, categoryId } = useViewInfo();
  const search = useUi((s) => s.search);
  const setSearch = useUi((s) => s.setSearch);
  const viewMode = useUi((s) => s.viewMode);
  const setViewMode = useUi((s) => s.setViewMode);
  const { data: all, visible, order, isPending } = useVisibleDocuments();
  const { pickAndImport } = useImport();
  const importHere = () => void pickAndImport(categoryId);
  const searchRef = useRef<HTMLInputElement>(null);
  const openHintId = useId();
  useLibraryShortcuts(order, searchRef);

  // Keep the selection within what's visible.
  const visibleSet = useMemo(() => new Set(order), [order]);
  useEffect(() => useSelection.getState().retain(visibleSet), [visibleSet]);

  let body;
  if (isPending) body = <LibrarySkeleton />;
  else if (!all?.length)
    body = (
      <EmptyState
        title={t("library.empty.title")}
        description={t("library.empty.description")}
        action={
          <Button onClick={importHere}>
            <PlusIcon /> {t("library.importPdfs")}
          </Button>
        }
      />
    );
  else if (!visible.length && search.trim())
    body = (
      <EmptyState
        icon={SearchXIcon}
        title={t("library.empty.noMatchesTitle")}
        description={t("library.empty.noMatchesDescription", { title, search: search.trim() })}
        action={
          <Button variant="outline" onClick={() => setSearch("")}>
            {t("library.empty.clearSearch")}
          </Button>
        }
      />
    );
  else if (!visible.length)
    body = (
      <EmptyState
        title={t("library.empty.categoryTitle", { title })}
        description={t("library.empty.categoryDescription")}
        action={
          <Button variant="outline" onClick={importHere}>
            <PlusIcon /> {t("library.importPdfs")}
          </Button>
        }
      />
    );
  else if (viewMode === "grid") body = <DocumentGrid docs={visible} order={order} />;
  else body = <DocumentList docs={visible} order={order} />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-16 shrink-0 items-center gap-2 px-3 sm:pr-4">
        <SidebarToggle />
        <div className="flex min-w-0 items-baseline gap-2.5 pl-1">
          <h1 className="min-w-0 truncate font-heading text-[22px] leading-tight font-semibold tracking-[-0.01em]">
            {title}
          </h1>
          <DocumentCount total={visible.length} />
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <div className="relative w-36 sm:w-56">
            <SearchIcon
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              ref={searchRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setSearch("");
              }}
              placeholder={t("library.searchPlaceholder")}
              aria-label={t("library.searchLabel")}
              aria-keyshortcuts={isMac ? "Meta+F" : "Control+F"}
              className="h-8 bg-card pl-8 dark:bg-input/30"
            />
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={viewMode}
            onValueChange={(v) => v && setViewMode(v as ViewMode)}
            aria-label={t("library.viewMode")}
          >
            <ToggleGroupItem value="grid" aria-label={t("library.gridView")}>
              <LayoutGridIcon />
            </ToggleGroupItem>
            <ToggleGroupItem value="list" aria-label={t("library.listView")}>
              <ListIcon />
            </ToggleGroupItem>
          </ToggleGroup>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void pickAndOpenExternal()}
                className="h-8"
                aria-label={t("library.openButton")}
                aria-describedby={openHintId}
              >
                <FolderOpenIcon />
                <span className="hidden md:inline">{t("library.openButton")}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent id={openHintId}>{t("library.openTooltip")}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="sm"
                onClick={importHere}
                className={cn("h-8")}
                aria-label={t("library.importTooltip", { title })}
              >
                <PlusIcon />
                <span className="hidden md:inline">{t("library.importButton")}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("library.importTooltip", { title })}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("shortcuts.button")}
                aria-keyshortcuts="Shift+? F1"
                onClick={openShortcuts}
              >
                <KeyboardIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <LabelWithShortcut label={t("shortcuts.button")} combo={SHORTCUTS.showShortcuts} />
            </TooltipContent>
          </Tooltip>
          <ThemeToggle />
        </div>
      </header>
      <div className="relative min-h-0 flex-1">
        {visible.length > 0 ? (
          <DocumentContextMenu order={order} categoryId={categoryId}>
            {body}
          </DocumentContextMenu>
        ) : (
          body
        )}
        <DropOverlay title={title} />
        <LibraryDialogs />
      </div>
    </div>
  );
}
