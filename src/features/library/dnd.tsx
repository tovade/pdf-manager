import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useState, type ReactNode } from "react";

import { useCategories, useDocuments, useMoveDocuments, useReorderCategories } from "@/lib/queries";
import { t } from "@/lib/i18n";
import { useSelection } from "@/stores/selection";

import { dragDataOf, dropDataOf } from "./dnd-types";
import { Thumbnail } from "./thumbnail";

/** Docs: whatever category is under the pointer. Categories: nearest category slot. */
const collisionDetection: CollisionDetection = (args) => {
  const active = dragDataOf(args.active);
  if (active?.type === "doc") {
    return pointerWithin(args).filter((c) => {
      const d = dropDataOf(args.droppableContainers.find((x) => x.id === c.id));
      return d?.type === "category" || d?.type === "category-target";
    });
  }
  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter((c) => dropDataOf(c)?.type === "category"),
  });
};

function DocsOverlay({ ids }: { ids: string[] }) {
  const { data: docs } = useDocuments();
  const first = docs?.find((d) => d.id === ids[0]);
  if (!first) return null;
  return (
    <div className="pointer-events-none relative w-28 -rotate-2 cursor-grabbing">
      {ids.length > 1 && (
        <div className="absolute inset-0 translate-x-1.5 translate-y-1.5 rotate-3 rounded-md border bg-card shadow" />
      )}
      <div className="relative overflow-hidden rounded-md border bg-card shadow-lg">
        <Thumbnail doc={first} width={160} className="aspect-[3/4] w-full" />
        <div className="truncate px-2 py-1 text-xs">{first.displayName}</div>
      </div>
      {ids.length > 1 && (
        <span className="absolute -top-2 -right-2 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground shadow">
          {ids.length}
        </span>
      )}
      <span className="sr-only">{t("common.documents", { count: ids.length })}</span>
    </div>
  );
}

export function LibraryDnd({ children }: { children: ReactNode }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [draggedDocs, setDraggedDocs] = useState<string[] | null>(null);
  const move = useMoveDocuments();
  const reorder = useReorderCategories();
  const { data: categories } = useCategories();

  const onDragStart = ({ active }: DragStartEvent) => {
    const data = dragDataOf(active);
    if (data?.type !== "doc") return;
    const { selected } = useSelection.getState();
    let ids: string[];
    if (selected.has(data.docId)) {
      ids = data.order.filter((id) => selected.has(id));
    } else {
      ids = [data.docId];
      useSelection.getState().set(ids, data.docId);
    }
    setDraggedDocs(ids);
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const data = dragDataOf(active);
    const target = dropDataOf(over);
    if (data?.type === "doc" && draggedDocs && target) {
      move.mutate({ ids: draggedDocs, categoryId: target.categoryId });
    } else if (data?.type === "category" && target?.type === "category" && categories) {
      const ids = categories.map((c) => c.id);
      const from = ids.indexOf(data.categoryId);
      const to = ids.indexOf(target.categoryId);
      if (from !== -1 && to !== -1 && from !== to) reorder.mutate(arrayMove(ids, from, to));
    }
    setDraggedDocs(null);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDraggedDocs(null)}
      accessibility={{
        announcements: {
          onDragStart: () =>
            draggedDocs
              ? t("library.dnd.pickedUp", { count: draggedDocs.length })
              : t("library.dnd.pickedUpUnknown"),
          onDragOver: ({ over }) => (over ? t("library.dnd.overCategory") : t("library.dnd.notOverTarget")),
          onDragEnd: ({ over }) => (over ? t("library.dnd.dropped") : t("library.dnd.dropCancelled")),
          onDragCancel: () => t("library.dnd.dragCancelled"),
        },
      }}
    >
      {children}
      <DragOverlay dropAnimation={null}>{draggedDocs ? <DocsOverlay ids={draggedDocs} /> : null}</DragOverlay>
    </DndContext>
  );
}
