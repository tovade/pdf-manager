import { t } from "@/lib/i18n";

/**
 * A key combination: modifiers (`mod` = ⌘ on macOS, Ctrl elsewhere) plus one key, written
 * as `KeyboardEvent.key` values ("Z", "Delete", "ArrowUp", …).
 */
export type Combo = readonly string[];

const MODIFIERS = ["ctrl", "alt", "shift", "mod"] as const;
type Modifier = (typeof MODIFIERS)[number];
const isModifier = (k: string): k is Modifier => (MODIFIERS as readonly string[]).includes(k);

/** macOS orders modifiers ⌃⌥⇧⌘; Windows/Linux write Ctrl+Alt+Shift. */
const ORDER: Record<"mac" | "other", Record<Modifier, number>> = {
  mac: { ctrl: 0, alt: 1, shift: 2, mod: 3 },
  other: { mod: 0, ctrl: 0, alt: 1, shift: 2 },
};

const MAC_GLYPHS: Record<string, string> = {
  mod: "⌘",
  ctrl: "⌃",
  alt: "⌥",
  shift: "⇧",
  Enter: "↩",
  Backspace: "⌫",
  Delete: "⌦",
};

const ARROWS: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };

function keyName(key: string, mac: boolean): string {
  if (mac && MAC_GLYPHS[key]) return MAC_GLYPHS[key];
  if (ARROWS[key]) return ARROWS[key];
  switch (key) {
    case "mod":
    case "ctrl":
      return t("shortcuts.keyNames.ctrl");
    case "alt":
      return t("shortcuts.keyNames.alt");
    case "shift":
      return t("shortcuts.keyNames.shift");
    case "Delete":
      return t("shortcuts.keyNames.delete");
    case "Backspace":
      return t("shortcuts.keyNames.backspace");
    case "Escape":
      return t("shortcuts.keyNames.escape");
    case "Enter":
      return t("shortcuts.keyNames.enter");
    case " ":
      return t("shortcuts.keyNames.space");
    case "Tab":
      return t("shortcuts.keyNames.tab");
    case "Home":
      return t("shortcuts.keyNames.home");
    case "End":
      return t("shortcuts.keyNames.end");
    case "PageUp":
      return t("shortcuts.keyNames.pageUp");
    case "PageDown":
      return t("shortcuts.keyNames.pageDown");
    // Pseudo-keys for the cheat sheet.
    case "Arrows":
      return t("shortcuts.keyNames.arrows");
    case "Wheel":
      return t("shortcuts.keyNames.wheel");
    case "Click":
      return t("shortcuts.keyNames.click");
    case "-":
      return "−";
    default:
      return key.length === 1 ? key.toUpperCase() : key;
  }
}

function sorted(combo: Combo, mac: boolean): string[] {
  const order = ORDER[mac ? "mac" : "other"];
  const mods = combo.filter(isModifier).sort((a, b) => order[a] - order[b]);
  return [...mods, ...combo.filter((k) => !isModifier(k))];
}

/** One label per key, in display order ("⇧", "⌘", "Z" / "Ctrl", "Shift", "Z"). */
export function comboKeys(combo: Combo, mac: boolean): string[] {
  return sorted(combo, mac).map((k) => keyName(k, mac));
}

/** The combination as text: "⇧⌘Z" on macOS, "Ctrl+Shift+Z" elsewhere. */
export function formatCombo(combo: Combo, mac: boolean): string {
  return comboKeys(combo, mac).join(mac ? "" : "+");
}

const ARIA_NAMES: Record<string, string> = { alt: "Alt", shift: "Shift", ctrl: "Control", " ": "Space" };

/** Value for `aria-keyshortcuts` ("Control+Shift+Z", "Meta+Z"). */
export function ariaKeyshortcuts(combo: Combo, mac: boolean): string {
  return sorted(combo, mac)
    .map((k) =>
      k === "mod" ? (mac ? "Meta" : "Control") : (ARIA_NAMES[k] ?? (k.length === 1 ? k.toUpperCase() : k)),
    )
    .join("+");
}
