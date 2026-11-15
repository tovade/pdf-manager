/** Drag payloads (dnd-kit `data`). */
export type DragData =
  { type: "doc"; docId: string; order: readonly string[] } | { type: "category"; categoryId: string };
/** Drop targets (dnd-kit `data`). `categoryId: null` = Uncategorized. */
export type DropData =
  { type: "category-target"; categoryId: string | null } | { type: "category"; categoryId: string };

export const docDragId = (id: string) => `doc:${id}`;
export const categoryDndId = (id: string) => `cat:${id}`;
export const UNCATEGORIZED_DROP_ID = "uncategorized";

interface HasData {
  data: { current?: unknown };
}

export function dragDataOf(item: HasData | null | undefined): DragData | undefined {
  return item?.data.current as DragData | undefined;
}

export function dropDataOf(item: HasData | null | undefined): DropData | undefined {
  return item?.data.current as DropData | undefined;
}
