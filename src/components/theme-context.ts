import { createContext, useContext } from "react";

import type { Palette, ResolvedTheme, ThemePreference } from "@/lib/theme/prefs";

export type { Palette, ResolvedTheme, ThemePreference };

export interface ThemeContextValue {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  palette: Palette;
  darkPages: boolean;
  setPreference: (p: ThemePreference) => void;
  setPalette: (p: Palette) => void;
  setDarkPages: (on: boolean) => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}
