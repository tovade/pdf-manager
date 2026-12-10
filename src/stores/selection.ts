import { create } from "zustand";

export interface SelectModifiers {
  /** Ctrl (Windows/Linux) or Cmd (macOS): toggle. */
  toggle: boolean;
  /** Shift: extend range from the anchor. */
  range: boolean;
}

interface SelectionState {
  selected: ReadonlySet<string>;
  anchor: string | null;
  /** Applies a click on `id` given the currently visible order. */
  click: (id: string, order: readonly string[], mods: SelectModifiers) => void;
  set: (ids: Iterable<string>, anchor?: string | null) => void;
  clear: () => void;
  /** Drops ids that no longer exist (after delete / filter changes). */
  retain: (visible: ReadonlySet<string>) => void;
}

/** Pure selection logic (exported for tests). */
export function applyClick(
  state: { selected: ReadonlySet<string>; anchor: string | null },
  id: string,
  order: readonly string[],
  mods: SelectModifiers,
): { selected: Set<string>; anchor: string | null } {
  if (mods.range && state.anchor !== null) {
    const a = order.indexOf(state.anchor);
    const b = order.indexOf(id);
    if (a !== -1 && b !== -1) {
      const [from, to] = a < b ? [a, b] : [b, a];
      const range = order.slice(from, to + 1);
      const selected = mods.toggle ? new Set([...state.selected, ...range]) : new Set(range);
      return { selected, anchor: state.anchor };
    }
  }
  if (mods.toggle) {
    const selected = new Set(state.selected);
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    return { selected, anchor: id };
  }
  return { selected: new Set([id]), anchor: id };
}

const EMPTY_SET: ReadonlySet<string> = new Set();

export const useSelection = create<SelectionState>()((set) => ({
  selected: EMPTY_SET,
  anchor: null,
  click: (id, order, mods) => set((s) => applyClick(s, id, order, mods)),
  set: (ids, anchor = null) => set({ selected: new Set(ids), anchor }),
  clear: () =>
    set((s) => (s.selected.size === 0 && s.anchor === null ? s : { selected: EMPTY_SET, anchor: null })),
  retain: (visible) =>
    set((s) => {
      if (s.selected.size === 0) return s;
      const next = [...s.selected].filter((id) => visible.has(id));
      if (next.length === s.selected.size) return s;
      return {
        selected: next.length ? new Set(next) : EMPTY_SET,
        anchor: s.anchor && visible.has(s.anchor) ? s.anchor : null,
      };
    }),
}));

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function modifiersOf(e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): SelectModifiers {
  return { toggle: isMac ? e.metaKey : e.ctrlKey, range: e.shiftKey };
}
