import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { InboxIcon, LibraryIcon, PlusIcon } from "lucide-react";
import { useMemo, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Category } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useCategories, useDeleteCategory, useDocuments, useReorderCategories } from "@/lib/queries";
import { LIBRARY_TAB, useUi, type LibraryView } from "@/stores/ui";

import logoUrl from "../../../assets/logo.svg?url";

import { BackupMenu } from "./backup-menu";
import { CategoryDialog } from "./category-dialog";
import { CategoryItem, DroppableViewItem, type CategoryActions } from "./category-item";
import { categoryIcon } from "./category-style";
import { categoryDndId } from "./dnd-types";
import { useImport } from "./import";
import { SidebarToggle } from "./sidebar-toggle";

function sameView(a: LibraryView, b: LibraryView): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind !== "category" || (b.kind === "category" && a.id === b.id);
}

export function AppSidebar() {
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  // The library header has its own toggle; a viewer tab has none, so offer one here.
  const viewingDoc = useUi((s) => s.activeTab !== LIBRARY_TAB);
  const { data: documents } = useDocuments();
  const { data: categories, isPending: categoriesPending } = useCategories();
  const reorder = useReorderCategories();
  const deleteCategory = useDeleteCategory();
  const { pickAndImport } = useImport();

  const [dialog, setDialog] = useState<{ open: boolean; category?: Category }>({ open: false });
  const [toDelete, setToDelete] = useState<Category | null>(null);

  const counts = useMemo(() => {
    const byCategory = new Map<string, number>();
    let uncategorized = 0;
    let bytes = 0;
    for (const d of documents ?? []) {
      bytes += d.sizeBytes;
      if (d.categoryId) byCategory.set(d.categoryId, (byCategory.get(d.categoryId) ?? 0) + 1);
      else uncategorized++;
    }
    return { byCategory, uncategorized, all: documents?.length ?? 0, bytes };
  }, [documents]);

  const sortableIds = useMemo(() => categories?.map((c) => categoryDndId(c.id)) ?? [], [categories]);

  const actions: CategoryActions = {
    onEdit: (category) => setDialog({ open: true, category }),
    onDelete: setToDelete,
    onImport: (c) => void pickAndImport(c.id),
    onMove: (c, delta) => {
      if (!categories) return;
      const ids = categories.map((x) => x.id);
      const from = ids.indexOf(c.id);
      const to = from + delta;
      if (from === -1 || to < 0 || to >= ids.length) return;
      ids.splice(from, 1);
      ids.splice(to, 0, c.id);
      reorder.mutate(ids);
    },
  };

  const confirmDelete = () => {
    if (!toDelete) return;
    const c = toDelete;
    deleteCategory.mutate(c.id, {
      onSuccess: () => {
        if (view.kind === "category" && view.id === c.id) setView({ kind: "all" });
      },
    });
    setToDelete(null);
  };
  const deleteCount = toDelete ? (counts.byCategory.get(toDelete.id) ?? 0) : 0;

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="px-4 pt-4 pb-2 group-data-[collapsible=icon]:px-2.5">
        <div className="flex items-center gap-2 font-semibold tracking-tight group-data-[collapsible=icon]:flex-col">
          <img src={logoUrl} alt="" className="size-7 shrink-0" draggable={false} />
          <span className="truncate group-data-[collapsible=icon]:hidden">{t("app.name")}</span>
          {viewingDoc && <SidebarToggle className="-mr-2 ml-auto group-data-[collapsible=icon]:mx-0" />}
        </div>
      </SidebarHeader>
      {viewingDoc && <SidebarSeparator className="hidden group-data-[collapsible=icon]:block" />}
      {/* Collapsed to icons, many categories still need to scroll. */}
      <SidebarContent className="group-data-[collapsible=icon]:overflow-y-auto">
        <SidebarGroup>
          <SidebarGroupLabel>{t("library.title")}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip={t("library.allPdfs")}
                  isActive={sameView(view, { kind: "all" })}
                  onClick={() => setView({ kind: "all" })}
                >
                  <LibraryIcon />
                  <span>{t("library.allPdfs")}</span>
                </SidebarMenuButton>
                <SidebarMenuBadge>{counts.all}</SidebarMenuBadge>
              </SidebarMenuItem>
              <DroppableViewItem
                icon={InboxIcon}
                label={t("library.uncategorized")}
                count={counts.uncategorized}
                active={sameView(view, { kind: "uncategorized" })}
                onSelect={() => setView({ kind: "uncategorized" })}
              />
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>{t("library.categories")}</SidebarGroupLabel>
          <Tooltip>
            <TooltipTrigger asChild>
              <SidebarGroupAction
                aria-label={t("library.newCategory")}
                onClick={() => setDialog({ open: true })}
              >
                <PlusIcon />
              </SidebarGroupAction>
            </TooltipTrigger>
            <TooltipContent side="right">{t("library.newCategory")}</TooltipContent>
          </Tooltip>
          <SidebarGroupContent>
            <SidebarMenu>
              {categoriesPending &&
                Array.from({ length: 3 }, (_, i) => (
                  <SidebarMenuItem key={i}>
                    <SidebarMenuSkeleton showIcon />
                  </SidebarMenuItem>
                ))}
              <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
                {categories?.map((c, index) => (
                  <CategoryItem
                    key={c.id}
                    category={c}
                    icon={categoryIcon(c.icon)}
                    count={counts.byCategory.get(c.id) ?? 0}
                    active={sameView(view, { kind: "category", id: c.id })}
                    index={index}
                    total={categories.length}
                    onSelect={() => setView({ kind: "category", id: c.id })}
                    actions={actions}
                  />
                ))}
              </SortableContext>
              {categories?.length === 0 && (
                <SidebarMenuItem>
                  <SidebarMenuButton
                    tooltip={t("library.newCategory")}
                    onClick={() => setDialog({ open: true })}
                    className="text-muted-foreground"
                  >
                    <PlusIcon />
                    <span>{t("library.newCategory")}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="flex-row items-center justify-between py-2 pr-2 pl-4 text-xs text-muted-foreground group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
        <span className="group-data-[collapsible=icon]:hidden">
          {t("library.footer", {
            pdfs: t("common.documents", { count: counts.all }),
            size: formatBytes(counts.bytes),
          })}
        </span>
        <BackupMenu />
      </SidebarFooter>

      <CategoryDialog
        open={dialog.open}
        category={dialog.category}
        onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
      />
      <AlertDialog open={toDelete !== null} onOpenChange={(open) => !open && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("categories.deleteTitle", { name: toDelete?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteCount > 0
                ? t("categories.deleteNonEmpty", { count: deleteCount })
                : t("categories.deleteEmpty")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmDelete}>
              {t("categories.deleteConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sidebar>
  );
}
