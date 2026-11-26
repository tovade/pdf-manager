import { TOOL_KEYS } from "@/features/annotations/store";
import { t } from "@/lib/i18n";
import { isMac } from "@/stores/selection";

import type { Combo } from "./keys";

/**
 * Key combinations shown in tooltips, menus and the cheat sheet. The handlers live with
 * their features (`use-library-shortcuts.ts`, `use-annotation-shortcuts.ts`, the viewer,
 * the tab strip, the organizer); keep these in sync with them.
 */
export const SHORTCUTS = {
  showShortcuts: ["?"],
  toggleSidebar: ["mod", "B"],
  closeTab: ["mod", "W"],
  nextTab: ["ctrl", "Tab"],
  previousTab: ["ctrl", "shift", "Tab"],
  search: ["mod", "F"],
  selectAll: ["mod", "A"],
  open: ["Enter"],
  rename: ["F2"],
  delete: isMac ? ["mod", "Backspace"] : ["Delete"],
  escape: ["Escape"],
  zoomIn: ["mod", "+"],
  zoomOut: ["mod", "-"],
  fitWidth: ["mod", "0"],
  findInDocument: ["mod", "F"],
  findNext: ["F3"],
  findPrevious: ["shift", "F3"],
  copy: ["mod", "C"],
  undo: ["mod", "Z"],
  redo: isMac ? ["shift", "mod", "Z"] : ["mod", "Y"],
} satisfies Record<string, Combo>;

export interface ShortcutEntry {
  label: string;
  /** Alternatives ("or"). */
  combos: readonly Combo[];
}

export interface ShortcutGroup {
  id: string;
  title: string;
  items: readonly ShortcutEntry[];
}

const S = SHORTCUTS;

/** Everything listed in the keyboard shortcut cheat sheet. */
export function shortcutGroups(): ShortcutGroup[] {
  const tools = Object.entries(TOOL_KEYS).map(([key, tool]) => ({
    label: t(`annotations.tools.${tool}`),
    combos: [[key]],
  }));
  return [
    {
      id: "general",
      title: t("shortcuts.groups.general"),
      items: [
        { label: t("shortcuts.showShortcuts"), combos: [S.showShortcuts, ["F1"]] },
        { label: t("shortcuts.toggleSidebar"), combos: [S.toggleSidebar] },
        { label: t("shortcuts.closeTab"), combos: [S.closeTab] },
        { label: t("shortcuts.nextTab"), combos: [S.nextTab] },
        { label: t("shortcuts.previousTab"), combos: [S.previousTab] },
      ],
    },
    {
      id: "library",
      title: t("shortcuts.groups.library"),
      items: [
        { label: t("shortcuts.search"), combos: [S.search] },
        {
          label: t("shortcuts.moveFocus"),
          combos: [["Arrows"], ["Home"], ["End"], ["PageUp"], ["PageDown"]],
        },
        {
          label: t("shortcuts.extendSelection"),
          combos: [
            ["shift", "Arrows"],
            ["shift", "Click"],
          ],
        },
        { label: t("shortcuts.toggleSelection"), combos: [[" "], ["mod", "Click"]] },
        { label: t("shortcuts.selectAll"), combos: [S.selectAll] },
        { label: t("shortcuts.openSelected"), combos: [S.open] },
        { label: t("shortcuts.renameSelected"), combos: [S.rename] },
        { label: t("shortcuts.deleteSelected"), combos: [S.delete] },
        { label: t("shortcuts.clearSelection"), combos: [S.escape] },
      ],
    },
    {
      id: "viewer",
      title: t("shortcuts.groups.viewer"),
      items: [
        { label: t("shortcuts.zoomIn"), combos: [S.zoomIn] },
        { label: t("shortcuts.zoomOut"), combos: [S.zoomOut] },
        { label: t("shortcuts.fitWidth"), combos: [S.fitWidth] },
        { label: t("shortcuts.findInDocument"), combos: [S.findInDocument] },
        { label: t("shortcuts.findNext"), combos: [S.findNext, ["Enter"]] },
        { label: t("shortcuts.findPrevious"), combos: [S.findPrevious, ["shift", "Enter"]] },
        { label: t("shortcuts.copyText"), combos: [S.copy] },
        { label: t("shortcuts.zoomWheel"), combos: [["mod", "Wheel"]] },
        { label: t("shortcuts.scrollPages"), combos: [["Arrows"], ["PageUp"], ["PageDown"]] },
        { label: t("shortcuts.railPages"), combos: [["ArrowUp"], ["ArrowDown"], ["Home"], ["End"]] },
      ],
    },
    {
      id: "annotations",
      title: t("shortcuts.groups.annotations"),
      items: [
        ...tools,
        { label: t("shortcuts.undo"), combos: [S.undo] },
        { label: t("shortcuts.redo"), combos: isMac ? [S.redo] : [S.redo, ["mod", "shift", "Z"]] },
        { label: t("shortcuts.deleteAnnotation"), combos: [["Delete"], ["Backspace"]] },
        { label: t("shortcuts.nudge"), combos: [["Arrows"], ["shift", "Arrows"]] },
        { label: t("shortcuts.escape"), combos: [S.escape] },
        { label: t("shortcuts.finishText"), combos: [S.escape, ["mod", "Enter"]] },
      ],
    },
    {
      id: "organizer",
      title: t("shortcuts.groups.organizer"),
      items: [
        { label: t("shortcuts.selectAllPages"), combos: [S.selectAll] },
        { label: t("shortcuts.extendSelection"), combos: [["shift", "Click"]] },
        { label: t("shortcuts.toggleSelection"), combos: [["mod", "Click"]] },
        { label: t("shortcuts.removePages"), combos: [["Delete"], ["Backspace"]] },
        { label: t("shortcuts.clearPageSelection"), combos: [S.escape] },
      ],
    },
  ];
}
