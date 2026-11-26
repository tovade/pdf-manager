import { useDndContext, useDroppable } from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  FilePlusIcon,
  MoreHorizontalIcon,
  PencilIcon,
  Trash2Icon,
  type LucideIcon,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Category } from "@/lib/api";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { categoryDndId, UNCATEGORIZED_DROP_ID, type DragData, type DropData } from "./dnd-types";
import { OS_DROP_ATTR, useOsDrag } from "./os-drop";

/** True while PDFs (from the app or the OS) are dragged over this target. */
function useDropHighlight(isOver: boolean, osTarget: string | null): boolean {
  const { active } = useDndContext();
  const draggingDocs = (active?.data.current as DragData | undefined)?.type === "doc";
  const osActive = useOsDrag((s) => s.active && s.target === osTarget);
  return (draggingDocs && isOver) || osActive;
}

const dropClasses = "bg-drop ring-2 ring-primary/70 ring-inset";

/** "Uncategorized" (and other built-in) entries that accept dropped PDFs. */
export function DroppableViewItem({
  icon: Icon,
  label,
  count,
  active,
  onSelect,
}: {
  icon: LucideIcon;
  label: string;
  count: number;
  active: boolean;
  onSelect: () => void;
}) {
  const data: DropData = { type: "category-target", categoryId: null };
  const { setNodeRef, isOver } = useDroppable({ id: UNCATEGORIZED_DROP_ID, data });
  const highlight = useDropHighlight(isOver, null);
  return (
    <SidebarMenuItem ref={setNodeRef} {...{ [OS_DROP_ATTR]: "" }}>
      <SidebarMenuButton
        tooltip={label}
        isActive={active}
        onClick={onSelect}
        className={cn(highlight && dropClasses)}
      >
        <Icon />
        <span>{label}</span>
      </SidebarMenuButton>
      <SidebarMenuBadge>{count}</SidebarMenuBadge>
    </SidebarMenuItem>
  );
}

export interface CategoryActions {
  onEdit: (c: Category) => void;
  onDelete: (c: Category) => void;
  onImport: (c: Category) => void;
  onMove: (c: Category, delta: -1 | 1) => void;
}

interface MenuComponents {
  Item: ComponentType<{
    onSelect?: () => void;
    disabled?: boolean;
    variant?: "default" | "destructive";
    children: ReactNode;
  }>;
  Separator: ComponentType;
}

function CategoryMenuItems({
  c,
  index,
  total,
  actions,
  Item,
  Separator,
}: { c: Category; index: number; total: number; actions: CategoryActions } & MenuComponents) {
  return (
    <>
      <Item onSelect={() => actions.onImport(c)}>
        <FilePlusIcon /> {t("categories.importHere")}
      </Item>
      <Item onSelect={() => actions.onEdit(c)}>
        <PencilIcon /> {t("categories.edit")}
      </Item>
      <Separator />
      <Item disabled={index === 0} onSelect={() => actions.onMove(c, -1)}>
        <ArrowUpIcon /> {t("categories.moveUp")}
      </Item>
      <Item disabled={index === total - 1} onSelect={() => actions.onMove(c, 1)}>
        <ArrowDownIcon /> {t("categories.moveDown")}
      </Item>
      <Separator />
      <Item variant="destructive" onSelect={() => actions.onDelete(c)}>
        <Trash2Icon /> {t("common.deleteEllipsis")}
      </Item>
    </>
  );
}

export function CategoryItem({
  category: c,
  icon: Icon,
  count,
  active,
  index,
  total,
  onSelect,
  actions,
}: {
  category: Category;
  icon: LucideIcon;
  count: number;
  active: boolean;
  index: number;
  total: number;
  onSelect: () => void;
  actions: CategoryActions;
}) {
  // Same shape serves as drag source (reorder) and drop target (move PDFs here).
  const data: DragData & DropData = { type: "category", categoryId: c.id };
  const { setNodeRef, attributes, listeners, transform, transition, isDragging, isOver } = useSortable({
    id: categoryDndId(c.id),
    data,
  });
  const highlight = useDropHighlight(isOver, c.id);
  const menuProps = { c, index, total, actions };
  const { state, isMobile } = useSidebar();

  return (
    <SidebarMenuItem
      ref={setNodeRef}
      {...{ [OS_DROP_ATTR]: c.id }}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && "z-10 opacity-80")}
    >
      <ContextMenu>
        {/* Tooltip set up by hand: SidebarMenuButton's own `tooltip` wraps it in a Tooltip root,
            which ContextMenuTrigger's asChild can't attach to. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <ContextMenuTrigger asChild>
              <SidebarMenuButton
                isActive={active}
                onClick={onSelect}
                className={cn(highlight && dropClasses)}
                {...attributes}
                {...listeners}
                aria-roledescription={t("categories.roleDescription")}
                aria-label={t("categories.itemLabel", { name: c.name, count })}
              >
                <Icon style={c.color ? { color: c.color } : undefined} />
                <span>{c.name}</span>
              </SidebarMenuButton>
            </ContextMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="right" align="center" hidden={state !== "collapsed" || isMobile}>
            {c.name}
          </TooltipContent>
        </Tooltip>
        <ContextMenuContent className="w-48">
          <CategoryMenuItems {...menuProps} Item={ContextMenuItem} Separator={ContextMenuSeparator} />
        </ContextMenuContent>
      </ContextMenu>
      <SidebarMenuBadge className="group-hover/menu-item:opacity-0 group-has-[[data-state=open]]/menu-item:opacity-0">
        {count}
      </SidebarMenuBadge>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <SidebarMenuAction showOnHover aria-label={t("categories.actionsFor", { name: c.name })}>
            <MoreHorizontalIcon />
          </SidebarMenuAction>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" className="w-48">
          <CategoryMenuItems {...menuProps} Item={DropdownMenuItem} Separator={DropdownMenuSeparator} />
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  );
}
