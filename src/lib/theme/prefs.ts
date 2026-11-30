/**
 * Appearance preferences: light/dark mode, colour palette and "dark pages". Stored per device
 * in localStorage (not SQLite) because index.html applies them before React loads, so there's
 * no flash of the wrong theme. Keep the inline script in index.html in sync with `readPrefs`.
 */

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

/**
 * Accent palettes (blue…amber) only change the accent hue; the full themes (paper, midnight,
 * forest, lavender, contrast) also tint the neutrals. Order = order in the picker.
 */
export const PALETTES = [
  "blue",
  "teal",
  "green",
  "violet",
  "rose",
  "amber",
  "paper",
  "midnight",
  "forest",
  "lavender",
  "contrast",
] as const;
export type Palette = (typeof PALETTES)[number];
export const DEFAULT_PALETTE: Palette = "blue";

/** Swatch colours for the palette picker (the palette's primary colour in light mode). */
export const PALETTE_SWATCHES: Record<Palette, string> = {
  blue: "oklch(0.53 0.19 259)",
  teal: "oklch(0.52 0.1 195)",
  green: "oklch(0.52 0.14 150)",
  violet: "oklch(0.52 0.2 295)",
  rose: "oklch(0.55 0.2 10)",
  amber: "oklch(0.56 0.15 55)",
  paper: "oklch(0.5 0.11 45)",
  midnight: "oklch(0.32 0.06 262)",
  forest: "oklch(0.48 0.12 145)",
  lavender: "oklch(0.62 0.12 300)",
  contrast: "oklch(0.2 0 0)",
};

export interface AppearancePrefs {
  mode: ThemePreference;
  palette: Palette;
  /** Show PDF pages with inverted lightness (reading in the dark). Display only. */
  darkPages: boolean;
}

export const STORAGE_KEY = "pdfshelf.appearance";
/** Before palettes, only the mode was stored, as a bare string. */
export const LEGACY_STORAGE_KEY = "pdfshelf.theme";

export const DEFAULT_PREFS: AppearancePrefs = { mode: "system", palette: DEFAULT_PALETTE, darkPages: false };

const isMode = (v: unknown): v is ThemePreference => v === "system" || v === "light" || v === "dark";
const isPalette = (v: unknown): v is Palette => PALETTES.includes(v as Palette);

/** Parses stored prefs defensively: unknown or missing fields fall back to defaults. */
export function parsePrefs(raw: string | null, legacy: string | null): AppearancePrefs {
  let data: unknown = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }
  if (data && typeof data === "object") {
    const d = data as Record<string, unknown>;
    return {
      mode: isMode(d.mode) ? d.mode : DEFAULT_PREFS.mode,
      palette: isPalette(d.palette) ? d.palette : DEFAULT_PREFS.palette,
      darkPages: d.darkPages === true,
    };
  }
  return { ...DEFAULT_PREFS, mode: isMode(legacy) ? legacy : DEFAULT_PREFS.mode };
}

export function readPrefs(): AppearancePrefs {
  try {
    return parsePrefs(localStorage.getItem(STORAGE_KEY), localStorage.getItem(LEGACY_STORAGE_KEY));
  } catch {
    return DEFAULT_PREFS;
  }
}

export function writePrefs(prefs: AppearancePrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    /* storage unavailable: preferences last for this session only */
  }
}

export function resolveMode(mode: ThemePreference, systemDark: boolean): ResolvedTheme {
  return mode === "system" ? (systemDark ? "dark" : "light") : mode;
}

/** Applies prefs to <html>: `.dark`, `data-theme`, `data-dark-pages` and `color-scheme`. */
export function applyToRoot(root: HTMLElement, resolved: ResolvedTheme, prefs: AppearancePrefs): void {
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
  if (prefs.palette === DEFAULT_PALETTE) root.removeAttribute("data-theme");
  else root.dataset.theme = prefs.palette;
  root.toggleAttribute("data-dark-pages", prefs.darkPages);
}
