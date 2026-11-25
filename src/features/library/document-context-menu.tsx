import {
  CheckIcon,
  FolderInputIcon,
  ExternalLinkIcon,
  FileDownIcon,
  FolderOpenIcon,
  InboxIcon,
  LayoutGridIcon,
  MergeIcon,
  PencilIcon,
  PlusIcon,
  ScanTextIcon,
  SquareDashedMousePointerIcon,
  Trash2Icon,
} from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { toast } from "sonner";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import type { Document } from "@/lib/api";
import { formatLabel, isPdf } from "@/lib/document-format";
import { t } from "@/lib/i18n";
import { useCategories, useDocuments, useMoveDocuments } from "@/lib/queries";
import { renameSelection, useLibraryActions } from "@/stores/library-actions";
import { isMac, useSelection } from "@/stores/selection";
import { formatCombo } from "@/features/shortcuts/keys";
import { SHORTCUTS } from "@/features/shortcuts/shortcuts";

import { categoryIcon } from "./category-style";
import { makeSearchable } from "./ocr";
import { useImport } from "./import";
import { openOrganizer } from "@/features/organizer/store";
import { exportCopy } from "@/features/viewer/export";

import { openDocuments } from "./open";
import { revealDocument, revealLabel } from "./reveal";

function MoveToSubmenu({ docs }: { docs: Document[] }) {
  const { data: categories } = useCategories();
  const move = useMoveDocuments();
  const ids = docs.map((d) => d.id);
  const allIn = (categoryId: string | null) => docs.every((d) => d.categoryId === categoryId);
  const moveTo = (categoryId: string | null, label: string) =>
    move.mutate(
      { ids, categoryId },
      { onSuccess: () => toast.success(t("library.moved", { count: ids.length, target: label })) },
    );

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <FolderInputIcon /> {t("library.menu.moveTo")}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="max-h-80 w-52 overflow-y-auto">
        <ContextMenuItem disabled={allIn(null)} onSelect={() => moveTo(null, t("library.uncategorized"))}>
          <InboxIcon /> {t("library.uncategorized")}
          {allIn(null) && <CheckIcon className="ml-auto" />}
        </ContextMenuItem>
        {categories && categories.length > 0 && <ContextMenuSeparator />}
        {categories?.map((c) => {
          const Icon = categoryIcon(c.icon);
          const here = allIn(c.id);
          return (
            <ContextMenuItem key={c.id} disabled={here} onSelect={() => moveTo(c.id, c.name)}>
              <Icon style={c.color ? { color: c.color } : undefined} />
              <span className="truncate">{c.name}</span>
              {here && <CheckIcon className="ml-auto" />}
            </ContextMenuItem>
          );
        })}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

/**
 * Context menu for the document grid/list. Right-clicking an unselected item selects it
 * first (like Finder/Explorer); right-clicking empty space offers library actions.
 */
export function DocumentContextMenu({
  order,
  categoryId,
  children,
}: {
  order: readonly string[];
  categoryId: string | null;
  children: ReactNode;
}) {
  const { data: allDocs } = useDocuments();
  const openDialog = useLibraryActions((s) => s.openDialog);
  const { pickAndImport } = useImport();
  const [targets, setTargets] = useState<Document[]>([]);

  const onContextMenu = (e: MouseEvent) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-doc-id]")?.dataset.docId;
    const sel = useSelection.getState();
    if (!id) {
      sel.clear();
      setTargets([]);
      return;
    }
    if (!sel.selected.has(id)) sel.set([id], id);
    const selected = useSelection.getState().selected;
    const byId = new Map((allDocs ?? []).map((d) => [d.id, d]));
    setTargets(order.filter((x) => selected.has(x)).flatMap((x) => byId.get(x) ?? []));
  };

  const ids = targets.map((d) => d.id);
  const single = targets.length === 1 ? targets[0] : undefined;
  // Organizing, merging, OCR and export work on PDFs only.
  const allPdfs = targets.every(isPdf);
  const singlePdf = single && isPdf(single) ? single : undefined;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="h-full" onContextMenu={onContextMenu}>
          {children}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        {targets.length === 0 ? (
          <>
            <ContextMenuItem onSelect={() => void pickAndImport(categoryId)}>
              <PlusIcon /> {t("library.importPdfsEllipsis")}
            </ContextMenuItem>
            <ContextMenuItem
              disabled={order.length === 0}
              onSelect={() => useSelection.getState().set(order)}
            >
              <SquareDashedMousePointerIcon /> {t("library.menu.selectAll")}
              <ContextMenuShortcut>{formatCombo(SHORTCUTS.selectAll, isMac)}</ContextMenuShortcut>
            </ContextMenuItem>
          </>
        ) : (
          <>
            <ContextMenuItem onSelect={() => openDocuments(targets)}>
              <ExternalLinkIcon />{" "}
              {single
                ? isPdf(single)
                  ? t("library.menu.open")
                  : t("library.menu.openIn", { app: formatLabel(single.format) })
                : t("library.menu.openMany", { count: targets.length })}
              <ContextMenuShortcut>{formatCombo(SHORTCUTS.open, isMac)}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => renameSelection(ids)}>
              <PencilIcon />{" "}
              {single ? t("library.menu.rename") : t("library.menu.renameMany", { count: targets.length })}
              <ContextMenuShortcut>{formatCombo(SHORTCUTS.rename, isMac)}</ContextMenuShortcut>
            </ContextMenuItem>
            <MoveToSubmenu docs={targets} />
            {singlePdf && (
              <ContextMenuItem disabled={singlePdf.missing} onSelect={() => openOrganizer([singlePdf.id])}>
                <LayoutGridIcon /> {t("library.menu.organize")}
              </ContextMenuItem>
            )}
            {!single && allPdfs && (
              <ContextMenuItem disabled={targets.some((d) => d.missing)} onSelect={() => openOrganizer(ids)}>
                <MergeIcon /> {t("library.menu.merge", { count: targets.length })}
              </ContextMenuItem>
            )}
            {singlePdf && (
              <ContextMenuItem disabled={singlePdf.missing} onSelect={() => void makeSearchable(singlePdf)}>
                <ScanTextIcon /> {t("library.menu.makeSearchable")}
              </ContextMenuItem>
            )}
            {singlePdf && (
              <ContextMenuItem disabled={singlePdf.missing} onSelect={() => void exportCopy(singlePdf)}>
                <FileDownIcon /> {t("library.menu.exportAnnotated")}
              </ContextMenuItem>
            )}
            {single && (
              <ContextMenuItem disabled={single.missing} onSelect={() => void revealDocument(single.id)}>
                <FolderOpenIcon /> {revealLabel}
              </ContextMenuItem>
            )}
            <ContextMenuSeparator />
            <ContextMenuItem variant="destructive" onSelect={() => openDialog({ kind: "delete", ids })}>
              <Trash2Icon />{" "}
              {single ? t("common.deleteEllipsis") : t("library.menu.deleteMany", { count: targets.length })}
              <ContextMenuShortcut>{formatCombo(SHORTCUTS.delete, isMac)}</ContextMenuShortcut>
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
