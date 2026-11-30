import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/lib/i18n";
import {
  applyToRoot,
  PALETTE_SWATCHES,
  PALETTES,
  readPrefs,
  resolveMode,
  writePrefs,
  type AppearancePrefs,
} from "@/lib/theme/prefs";

import { ThemeContext, useTheme, type Palette, type ThemePreference } from "./theme-context";

const media = (): MediaQueryList => window.matchMedia("(prefers-color-scheme: dark)");

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<AppearancePrefs>(readPrefs);
  const [systemDark, setSystemDark] = useState(() => media().matches);

  useEffect(() => {
    const mql = media();
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  const resolved = resolveMode(prefs.mode, systemDark);

  useEffect(() => {
    applyToRoot(document.documentElement, resolved, prefs);
  }, [resolved, prefs]);

  // The native title bar follows the OS unless told otherwise; null = follow the OS again.
  useEffect(() => {
    if (!isTauri()) return;
    getCurrentWindow()
      .setTheme(prefs.mode === "system" ? null : prefs.mode)
      .catch((e: unknown) => console.warn("Could not set the window theme", e));
  }, [prefs.mode]);

  const update = useCallback((patch: Partial<AppearancePrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      writePrefs(next);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({
      preference: prefs.mode,
      resolved,
      palette: prefs.palette,
      darkPages: prefs.darkPages,
      setPreference: (mode: ThemePreference) => update({ mode }),
      setPalette: (palette: Palette) => update({ palette }),
      setDarkPages: (darkPages: boolean) => update({ darkPages }),
    }),
    [prefs, resolved, update],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

function Swatch({ palette }: { palette: Palette }) {
  return (
    <span
      aria-hidden
      className="size-3.5 shrink-0 rounded-full ring-1 ring-foreground/15"
      data-color-swatch
      style={{ background: PALETTE_SWATCHES[palette] }}
    />
  );
}

export function ThemeToggle() {
  const { preference, resolved, palette, darkPages, setPreference, setPalette, setDarkPages } = useTheme();
  const Icon = preference === "system" ? MonitorIcon : resolved === "dark" ? MoonIcon : SunIcon;
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t("theme.label")}>
              <Icon />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{t("theme.label")}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>{t("theme.mode")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={preference} onValueChange={(v) => setPreference(v as ThemePreference)}>
          <DropdownMenuRadioItem value="system">
            <MonitorIcon /> {t("theme.system")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="light">
            <SunIcon /> {t("theme.light")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <MoonIcon /> {t("theme.dark")}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t("theme.palette")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={palette} onValueChange={(v) => setPalette(v as Palette)}>
          {PALETTES.map((p) => (
            <DropdownMenuRadioItem key={p} value={p}>
              <Swatch palette={p} /> {t(`theme.palettes.${p}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={darkPages} onCheckedChange={setDarkPages}>
          {t("theme.darkPages")}
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
