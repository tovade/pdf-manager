import { ChevronDownIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { MAX_FONT_SIZE, MIN_FONT_SIZE } from "./shapes";

const PRESETS = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72];

/** Rounds to 0.5pt and clamps to the supported range; null for anything that isn't a positive number. */
function normalizeFontSize(v: number): number | null {
  if (!Number.isFinite(v) || v <= 0) return null;
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(v * 2) / 2));
}

/**
 * Word-style font size combobox: type a size (Enter/blur applies, Esc reverts, ↑/↓ step by
 * 1pt) or pick a preset. `value` is null when the selection has mixed sizes.
 */
export function FontSizeBox({ value, onChange }: { value: number | null; onChange: (size: number) => void }) {
  const shown = value === null ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  // Re-sync the draft when the value changes from outside (selection change, undo, …).
  const [synced, setSynced] = useState(shown);
  if (synced !== shown) {
    setSynced(shown);
    setDraft(shown);
  }
  /** Set by Esc so the blur it causes doesn't apply the abandoned draft. */
  const cancelled = useRef(false);

  const apply = (raw: string) => {
    const size = normalizeFontSize(Number.parseFloat(raw));
    if (size === null) {
      setDraft(shown);
      return;
    }
    setDraft(String(size));
    if (size !== value) onChange(size);
  };

  const step = (delta: number) => {
    const base = Number.parseFloat(draft);
    const next = normalizeFontSize((Number.isFinite(base) ? Math.round(base) : (value ?? 12)) + delta);
    if (next !== null) apply(String(next));
  };

  return (
    <div className="flex items-center">
      <Tooltip>
        <TooltipTrigger asChild>
          <Input
            aria-label={t("annotations.fontSize")}
            inputMode="decimal"
            value={draft}
            placeholder="–"
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={() => {
              if (cancelled.current) cancelled.current = false;
              else apply(draft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                apply(draft);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setDraft(shown);
                cancelled.current = true;
                e.currentTarget.blur();
              } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                step(e.key === "ArrowUp" ? 1 : -1);
              }
            }}
            className="h-7 w-12 rounded-r-none px-1.5 text-center tabular-nums md:text-xs"
          />
        </TooltipTrigger>
        <TooltipContent>{t("annotations.fontSize")}</TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t("annotations.fontSizePresets")}
            className="h-7 w-5 rounded-l-none border-l-0"
          >
            <ChevronDownIcon className="size-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-72 min-w-16 overflow-y-auto">
          {PRESETS.map((size) => (
            <DropdownMenuItem
              key={size}
              onSelect={() => apply(String(size))}
              className={cn("justify-center tabular-nums", size === value && "font-semibold")}
            >
              {size}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
