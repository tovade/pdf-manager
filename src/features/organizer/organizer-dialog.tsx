import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useQueryClient } from "@tanstack/react-query";
import { FilePlusIcon, Loader2Icon, RotateCcwIcon, RotateCwIcon, Trash2Icon } from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { thumbnailUrl } from "@/features/library/thumbnail-url";
import type { Document } from "@/lib/api";
import { toolbarKeyDown } from "@/lib/a11y";
import { isPdf } from "@/lib/document-format";
import { t } from "@/lib/i18n";
import { useDocuments } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { isMac } from "@/stores/selection";

import {
  appendDocument,
  defaultName,
  isUnchanged,
  movePages,
  pagesOf,
  rangeKeys,
  removePages,
  rotatePages,
  toSpecs,
  type OrganizerPage,
} from "./pages";
import { saveComposed } from "./save";
import { useOrganizer } from "./store";

const THUMB_WIDTH = 200;

function ToolButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} disabled={disabled}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

interface PageCardProps {
  page: OrganizerPage;
  doc: Document;
  position: number;
  selected: boolean;
  /** Dimmed while another selected page is being dragged (they move together). */
  carried: boolean;
  showSource: boolean;
  onCardClick: (key: string, e: MouseEvent) => void;
  onRotate: (key: string, delta: 90 | -90) => void;
  onRemove: (key: string) => void;
}

const PageCard = memo(function PageCard({
  page,
  doc,
  position,
  selected,
  carried,
  showSource,
  onCardClick,
  onRotate,
  onRemove,
}: PageCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: page.key,
  });
  const sideways = page.rotate % 180 !== 0;
  // Buttons on the card shouldn't also select it.
  const act = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={(e) => onCardClick(page.key, e)}
      aria-label={t("organizer.page", { number: position })}
      aria-selected={selected}
      className={cn(
        "group relative flex cursor-grab flex-col gap-1.5 rounded-lg p-1.5 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "bg-primary/10 ring-2 ring-primary" : "hover:bg-muted",
        isDragging && "z-10 cursor-grabbing opacity-90 shadow-lg",
        carried && "opacity-40",
      )}
    >
      <div className="flex aspect-[3/4] items-center justify-center overflow-hidden rounded-md bg-muted/60">
        <img
          src={thumbnailUrl(doc, page.pageIndex, THUMB_WIDTH)}
          alt=""
          aria-hidden
          draggable={false}
          loading="lazy"
          decoding="async"
          className="max-h-full max-w-full bg-white object-contain shadow-sm transition-transform duration-200"
          style={{ transform: `rotate(${String(page.rotate)}deg) scale(${sideways ? "0.75" : "1"})` }}
        />
      </div>
      <div className="absolute top-2.5 right-2.5 flex gap-0.5 rounded-md bg-background/90 opacity-0 shadow-sm transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("organizer.rotateLeft")}
          onClick={act(() => onRotate(page.key, -90))}
        >
          <RotateCcwIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("organizer.rotateRight")}
          onClick={act(() => onRotate(page.key, 90))}
        >
          <RotateCwIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("organizer.removePage")}
          onClick={act(() => onRemove(page.key))}
        >
          <Trash2Icon />
        </Button>
      </div>
      <div className="min-w-0 text-center text-xs leading-tight" aria-hidden>
        <span className="font-medium tabular-nums">{position}</span>
        {showSource && (
          <span className="block truncate text-muted-foreground" title={doc.displayName}>
            {t("organizer.sourcePage", { name: doc.displayName, number: page.pageIndex + 1 })}
          </span>
        )}
      </div>
    </div>
  );
});

function Organizer({ docIds }: { docIds: string[] }) {
  const close = useOrganizer((s) => s.close);
  const qc = useQueryClient();
  const { data: allDocs } = useDocuments();
  const byId = useMemo(() => new Map((allDocs ?? []).map((d) => [d.id, d])), [allDocs]);
  const initial = useMemo(() => docIds.flatMap((id) => byId.get(id) ?? []).filter(isPdf), [docIds, byId]);

  const [pages, setPages] = useState<OrganizerPage[]>(() => pagesOf(initial));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  /** Set just after a drop, so the click that follows doesn't reset the selection. */
  const justDropped = useRef(false);
  const [replace, setReplace] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Pages whose document disappeared (deleted elsewhere) are dropped.
  const visible = useMemo(() => pages.filter((p) => byId.has(p.documentId)), [pages, byId]);
  const sortableIds = useMemo(() => visible.map((p) => p.key), [visible]);
  const sources = useMemo(() => {
    const ids = [...new Set(visible.map((p) => p.documentId))];
    return ids.flatMap((id) => byId.get(id) ?? []);
  }, [visible, byId]);
  const merging = sources.length > 1;
  const name = nameDraft ?? defaultName(sources.length ? sources : initial, replace);
  const unchanged = useMemo(() => isUnchanged(visible, initial), [visible, initial]);

  const visibleRef = useRef(visible);
  const anchorRef = useRef(anchor);
  useEffect(() => {
    visibleRef.current = visible;
    anchorRef.current = anchor;
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const selectOnly = useCallback((keys: string[]) => setSelected(new Set(keys)), []);
  const handleCardClick = useCallback((key: string, e: MouseEvent) => {
    if (justDropped.current) return;
    if (e.shiftKey && anchorRef.current) {
      setSelected(new Set(rangeKeys(visibleRef.current, anchorRef.current, key)));
      return;
    }
    if (isMac ? e.metaKey : e.ctrlKey) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    } else {
      setSelected(new Set([key]));
    }
    setAnchor(key);
  }, []);

  const removeKeys = useCallback((keys: ReadonlySet<string>) => {
    setPages((p) => removePages(p, keys));
    setSelected((s) => new Set([...s].filter((k) => !keys.has(k))));
  }, []);
  const rotateKeys = useCallback(
    (keys: ReadonlySet<string>, delta: 90 | -90) => setPages((p) => rotatePages(p, keys, delta)),
    [],
  );
  const handleRotateOne = useCallback(
    (key: string, delta: 90 | -90) => rotateKeys(new Set([key]), delta),
    [rotateKeys],
  );
  const handleRemoveOne = useCallback((key: string) => removeKeys(new Set([key])), [removeKeys]);

  const onDragStart = ({ active }: DragStartEvent) => {
    const key = String(active.id);
    setDragging(key);
    if (!selected.has(key)) selectOnly([key]);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    justDropped.current = true;
    setTimeout(() => {
      justDropped.current = false;
    }, 0);
    if (!over) return;
    const key = String(active.id);
    const overKey = String(over.id);
    const moving = selected.has(key) ? selected : new Set([key]);
    if (key === overKey || moving.has(overKey)) return;
    setPages((p) => movePages(p, moving, key, overKey));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.key === "Delete" || e.key === "Backspace") && selected.size) {
      e.preventDefault();
      removeKeys(selected);
    } else if (e.key.toLowerCase() === "a" && (isMac ? e.metaKey : e.ctrlKey)) {
      e.preventDefault();
      selectOnly(visible.map((p) => p.key));
    }
  };

  const save = async () => {
    setSaving(true);
    const ok = await saveComposed(qc, {
      pages: toSpecs(visible),
      name: name.trim(),
      categoryId: sources[0]?.categoryId ?? null,
      deleteSources: replace,
    });
    setSaving(false);
    if (ok) close();
  };

  const addable = useMemo(() => (allDocs ?? []).filter((d) => !d.missing && isPdf(d)), [allDocs]);
  const title = merging ? t("organizer.mergeTitle") : t("organizer.organizeTitle");

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && close()}>
      <DialogContent
        className="flex h-[min(90vh,900px)] w-[min(1100px,calc(100vw-2rem))] flex-col gap-3 sm:max-w-none"
        onEscapeKeyDown={(e) => {
          // First Escape clears the selection; the next one closes.
          if (selected.size) {
            e.preventDefault();
            selectOnly([]);
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t("organizer.description")}</DialogDescription>
        </DialogHeader>

        <div
          className="flex items-center gap-1 border-y py-1.5"
          role="toolbar"
          aria-label={title}
          onKeyDown={toolbarKeyDown}
        >
          <span className="mr-2 text-xs text-muted-foreground tabular-nums" role="status">
            {t("common.pages", { count: visible.length })}
            {selected.size > 0 && t("organizer.selectedCount", { count: selected.size })}
          </span>
          <ToolButton
            label={t("organizer.rotateSelectedLeft")}
            disabled={!selected.size}
            onClick={() => rotateKeys(selected, -90)}
          >
            <RotateCcwIcon />
          </ToolButton>
          <ToolButton
            label={t("organizer.rotateSelectedRight")}
            disabled={!selected.size}
            onClick={() => rotateKeys(selected, 90)}
          >
            <RotateCwIcon />
          </ToolButton>
          <ToolButton
            label={t("organizer.removeSelected")}
            disabled={!selected.size}
            onClick={() => removeKeys(selected)}
          >
            <Trash2Icon />
          </ToolButton>
          <Button
            variant="ghost"
            size="sm"
            disabled={!visible.length}
            onClick={() => selectOnly(selected.size === visible.length ? [] : visible.map((p) => p.key))}
          >
            {selected.size === visible.length && visible.length > 0
              ? t("organizer.selectNone")
              : t("organizer.selectAll")}
          </Button>
          <div className="ml-auto">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm">
                  <FilePlusIcon /> {t("organizer.addPdf")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-80 w-72 overflow-y-auto">
                {addable.map((d) => (
                  <DropdownMenuItem key={d.id} onSelect={() => setPages((p) => appendDocument(p, d))}>
                    <span className="truncate">{d.displayName}</span>
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                      {t("common.pages", { count: d.pageCount })}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <div
          className="-mx-1 min-h-0 flex-1 overflow-y-auto rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          tabIndex={0}
          role="listbox"
          aria-multiselectable
          aria-label={t("organizer.pagesLabel")}
          onKeyDown={onKeyDown}
          onClick={(e) => {
            if (e.target === e.currentTarget) selectOnly([]);
          }}
        >
          {visible.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              {t("organizer.noPages")}
            </div>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDragCancel={() => setDragging(null)}
            >
              <SortableContext items={sortableIds} strategy={rectSortingStrategy}>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-2 py-1">
                  {visible.map((page, i) => {
                    const doc = byId.get(page.documentId);
                    if (!doc) return null;
                    return (
                      <PageCard
                        key={page.key}
                        page={page}
                        doc={doc}
                        position={i + 1}
                        selected={selected.has(page.key)}
                        carried={dragging !== null && dragging !== page.key && selected.has(page.key)}
                        showSource={merging}
                        onCardClick={handleCardClick}
                        onRotate={handleRotateOne}
                        onRemove={handleRemoveOne}
                      />
                    );
                  })}
                </div>
              </SortableContext>
            </DndContext>
          )}
        </div>

        <DialogFooter className="items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
            <div className="flex min-w-0 items-center gap-2">
              <Label htmlFor="organizer-name" className="shrink-0">
                {t("common.name")}
              </Label>
              <Input
                id="organizer-name"
                value={name}
                onChange={(e) => setNameDraft(e.target.value)}
                className="h-8 w-64 max-w-full"
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={replace}
                onChange={(e) => setReplace(e.target.checked)}
              />
              {merging
                ? t("organizer.deleteOriginals", { count: sources.length })
                : t("organizer.replaceOriginal")}
            </label>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" onClick={close} disabled={saving}>
              {t("common.cancel")}
            </Button>
            <Button
              onClick={() => void save()}
              disabled={saving || visible.length === 0 || unchanged || !name.trim()}
              title={unchanged ? t("organizer.nothingChanged") : undefined}
            >
              {saving && <Loader2Icon className="animate-spin" aria-hidden />}
              {replace ? t("organizer.saveAndReplace") : t("organizer.saveAsNew")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The page organizer, opened with `openOrganizer(docIds)`. Mounted once at the app root. */
export function OrganizerDialog() {
  const docIds = useOrganizer((s) => s.docIds);
  if (!docIds) return null;
  return <Organizer key={docIds.join(",")} docIds={docIds} />;
}
