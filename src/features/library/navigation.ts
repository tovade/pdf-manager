import type { KeyboardEvent } from "react";

import { useSelection } from "@/stores/selection";

/**
 * Target index for a navigation key in a grid of `cols` columns (a list is `cols = 1`).
 * Returns null if the key isn't a navigation key.
 */
export function navigate(
  current: number,
  key: string,
  count: number,
  cols: number,
  pageItems: number,
): number | null {
  if (count === 0) return null;
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, i));
  const isNavKey = /^(Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down))$/.test(key);
  if (current < 0) {
    // Nothing focused yet: End jumps to the last item, any other nav key to the first.
    if (!isNavKey) return null;
    return key === "End" ? count - 1 : 0;
  }
  switch (key) {
    case "ArrowRight":
      return cols > 1 ? clamp(current + 1) : null;
    case "ArrowLeft":
      return cols > 1 ? clamp(current - 1) : null;
    case "ArrowDown":
      return clamp(current + cols);
    case "ArrowUp":
      return clamp(current - cols);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "PageDown":
      return clamp(current + Math.max(cols, pageItems));
    case "PageUp":
      return clamp(current - Math.max(cols, pageItems));
    default:
      return null;
  }
}

/** Focuses a document element once the virtualizer has rendered it. */
export function focusDocument(id: string): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-doc-id="${CSS.escape(id)}"]`)
        ?.focus({ preventScroll: true });
    }),
  );
}

/** Keyboard handler for a document listbox (grid or list). */
export function listKeyHandler(opts: {
  order: readonly string[];
  cols: number;
  /** Items per page (read lazily, on keypress). */
  pageItems: () => number;
  scrollToIndex: (index: number) => void;
}) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const activeId = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-doc-id]")
      ?.dataset.docId;
    const { anchor, click } = useSelection.getState();
    const current = opts.order.indexOf(activeId ?? anchor ?? "");
    const next = navigate(current, e.key, opts.order.length, opts.cols, opts.pageItems());
    if (next === null) return;
    const id = opts.order[next];
    if (!id) return;
    e.preventDefault();
    click(id, opts.order, { toggle: false, range: e.shiftKey });
    opts.scrollToIndex(next);
    focusDocument(id);
  };
}
