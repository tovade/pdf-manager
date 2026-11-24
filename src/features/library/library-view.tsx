import {
  FileDownIcon,
  FolderOpenIcon,
  LayoutGridIcon,
  ListIcon,
  PlusIcon,
  SearchIcon,
  SearchXIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef } from "react";

import { ThemeToggle } from "@/components/theme";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { pickAndOpenExternal } from "@/features/external/external";
import { useCategories } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useSelection } from "@/stores/selection";
import { useUi, type ViewMode } from "@/stores/ui";

import { DocumentContextMenu } from "./document-context-menu";
import { DocumentGrid } from "./document-grid";
import { DocumentList } from "./document-list";
import { EmptyState } from "./empty-state";
import { useImport } from "./import";
import { LibraryDialogs } from "./library-dialogs";
import { useOsDrag } from "./os-drop";
import { useLibraryShortcuts } from "./use-library-shortcuts";
import { useVisibleDocuments } from "./visible-documents";

function useViewInfo() {
  const view = useUi((s) => s.view);
  const { data: categories } = useCategories();
  if (view.kind === "all") return { title: "All PDFs", categoryId: null };
  if (view.kind === "uncategorized") return { title: "Uncategorized", categoryId: null };
  return { title: categories?.find((c) => c.id === view.id)?.name ?? "Category", categoryId: view.id };
}

function DropOverlay({ title }: { title: string }) {
  const { active, pdfCount, target } = useOsDrag();
  // Only show over the main area (sidebar targets highlight themselves).
  if (!active || target !== undefined) return null;
  return (
    <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-drop backdrop-blur-[1px]">
      <div className="flex flex-col items-center gap-2 rounded-lg bg-background/90 px-6 py-4 text-center shadow">
        <FileDownIcon className="size-7 text-primary" />
        <p className="text-sm font-medium">
          {pdfCount > 0 ? `Drop to import into ${title}` : "Only PDF files can be imported"}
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
      aria-label="Loading"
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
  const selectedCount = useSelection((s) => s.selected.size);
  useLibraryShortcuts(order, searchRef);

  // Keep the selection within what's visible.
  const visibleSet = useMemo(() => new Set(order), [order]);
  useEffect(() => useSelection.getState().retain(visibleSet), [visibleSet]);

  let body;
  if (isPending) body = <LibrarySkeleton />;
  else if (!all?.length)
    body = (
      <EmptyState
        title="Drop PDFs here to get started"
        description="Drag files from your file manager into this window, or import them."
        action={
          <Button onClick={importHere}>
            <PlusIcon /> Import PDFs
          </Button>
        }
      />
    );
  else if (!visible.length && search.trim())
    body = (
      <EmptyState
        icon={SearchXIcon}
        title="No matches"
        description={`Nothing in ${title} matches “${search.trim()}”.`}
        action={
          <Button variant="outline" onClick={() => setSearch("")}>
            Clear search
          </Button>
        }
      />
    );
  else if (!visible.length)
    body = (
      <EmptyState
        title={`${title} is empty`}
        description="Drop PDFs here, or drag them from another category onto this one in the sidebar."
        action={
          <Button variant="outline" onClick={importHere}>
            <PlusIcon /> Import PDFs
          </Button>
        }
      />
    );
  else if (viewMode === "grid") body = <DocumentGrid docs={visible} order={order} />;
  else body = <DocumentList docs={visible} order={order} />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <SidebarTrigger />
        <h1 className="min-w-0 truncate text-sm font-semibold">{title}</h1>
        {visible.length > 0 && (
          <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline" aria-live="polite">
            {selectedCount > 0 ? `${selectedCount} of ${visible.length} selected` : visible.length}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <div className="relative w-36 sm:w-56">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setSearch("");
              }}
              placeholder="Search"
              aria-label="Search PDFs by name"
              className="h-8 pl-8"
            />
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={viewMode}
            onValueChange={(v) => v && setViewMode(v as ViewMode)}
            aria-label="View mode"
          >
            <ToggleGroupItem value="grid" aria-label="Grid view">
              <LayoutGridIcon />
            </ToggleGroupItem>
            <ToggleGroupItem value="list" aria-label="List view">
              <ListIcon />
            </ToggleGroupItem>
          </ToggleGroup>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="sm" variant="outline" onClick={() => void pickAndOpenExternal()} className="h-8">
                <FolderOpenIcon />
                <span className="hidden md:inline">Open</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Open a PDF to view and edit without adding it to the library</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="sm" onClick={importHere} className={cn("h-8")}>
                <PlusIcon />
                <span className="hidden md:inline">Import</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Import PDFs into {title}</TooltipContent>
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
