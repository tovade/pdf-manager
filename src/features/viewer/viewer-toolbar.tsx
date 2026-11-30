import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MoveHorizontalIcon,
  PanelLeftIcon,
  ScanIcon,
  SunMoonIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { useTheme } from "@/components/theme-context";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ariaKeyshortcuts, type Combo } from "@/features/shortcuts/keys";
import { LabelWithShortcut } from "@/features/shortcuts/shortcut-keys";
import { SHORTCUTS } from "@/features/shortcuts/shortcuts";
import { toolbarKeyDown } from "@/lib/a11y";
import { t } from "@/lib/i18n";
import { isMac } from "@/stores/selection";

import type { FitMode } from "./layout";

const PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

function IconButton({
  label,
  shortcut,
  onClick,
  disabled,
  children,
}: {
  label: string;
  shortcut?: Combo;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-keyshortcuts={shortcut && ariaKeyshortcuts(shortcut, isMac)}
          onClick={onClick}
          disabled={disabled}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <LabelWithShortcut label={label} combo={shortcut} />
      </TooltipContent>
    </Tooltip>
  );
}

/** Page number field: shows the current page, accepts a typed page on Enter. */
function PageField({ page, count, onGo }: { page: number; count: number; onGo: (index: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const countId = useId();
  const commit = () => {
    if (draft === null) return;
    const n = Number.parseInt(draft, 10);
    if (Number.isFinite(n)) onGo(Math.min(count, Math.max(1, n)) - 1);
    setDraft(null);
  };
  return (
    <div className="flex items-center gap-1.5 text-sm">
      <Input
        value={draft ?? String(page + 1)}
        inputMode="numeric"
        aria-label={t("viewer.pageNumber")}
        aria-describedby={countId}
        className="h-7 w-12 px-1.5 text-center tabular-nums"
        onFocus={(e) => {
          setDraft(String(page + 1));
          e.target.select();
        }}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commit();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
      />
      <span className="text-muted-foreground tabular-nums" aria-hidden>
        / {count}
      </span>
      <span id={countId} className="sr-only">
        {t("viewer.pageOf", { count })}
      </span>
    </div>
  );
}

/** Shows pages with inverted lightness (a global display preference, see theme.tsx). */
function DarkPagesToggle() {
  const { darkPages, setDarkPages } = useTheme();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={darkPages}
          onPressedChange={setDarkPages}
          aria-label={t("theme.darkPages")}
        >
          <SunMoonIcon />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{t("theme.darkPagesTooltip")}</TooltipContent>
    </Tooltip>
  );
}

export interface ViewerToolbarProps {
  title: string;
  page: number;
  pageCount: number;
  zoom: number;
  fit: FitMode;
  showThumbnails: boolean;
  onToggleThumbnails: () => void;
  onGoToPage: (index: number) => void;
  onZoom: (zoom: number) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: (mode: Exclude<FitMode, null>) => void;
  /** Extra controls (annotation tools, export) on the right. */
  children?: ReactNode;
}

export function ViewerToolbar(p: ViewerToolbarProps) {
  return (
    <div
      role="toolbar"
      aria-label={t("viewer.toolbar")}
      onKeyDown={toolbarKeyDown}
      className="flex h-11 shrink-0 items-center gap-1 overflow-x-auto border-b bg-background px-2"
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={p.showThumbnails}
            onPressedChange={p.onToggleThumbnails}
            aria-label={t("viewer.thumbnails")}
          >
            <PanelLeftIcon />
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>{t("viewer.thumbnails")}</TooltipContent>
      </Tooltip>
      <Separator orientation="vertical" className="mx-1 h-5" />

      <IconButton
        label={t("viewer.previousPage")}
        onClick={() => p.onGoToPage(p.page - 1)}
        disabled={p.page <= 0}
      >
        <ChevronLeftIcon />
      </IconButton>
      <PageField page={p.page} count={p.pageCount} onGo={p.onGoToPage} />
      <IconButton
        label={t("viewer.nextPage")}
        onClick={() => p.onGoToPage(p.page + 1)}
        disabled={p.page >= p.pageCount - 1}
      >
        <ChevronRightIcon />
      </IconButton>
      <Separator orientation="vertical" className="mx-1 h-5" />

      <IconButton label={t("viewer.zoomOut")} shortcut={SHORTCUTS.zoomOut} onClick={p.onZoomOut}>
        <ZoomOutIcon />
      </IconButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="w-20 justify-between tabular-nums"
            aria-label={t("viewer.zoomLevel", { percent: `${String(Math.round(p.zoom * 100))}%` })}
          >
            {Math.round(p.zoom * 100)}%
            <ChevronDownIcon className="opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-40">
          <DropdownMenuItem onSelect={() => p.onFit("width")}>
            <MoveHorizontalIcon /> {t("viewer.fitWidth")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => p.onFit("page")}>
            <ScanIcon /> {t("viewer.fitPage")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {PRESETS.map((z) => (
            <DropdownMenuItem key={z} onSelect={() => p.onZoom(z)} className="tabular-nums">
              {z * 100}%
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <IconButton label={t("viewer.zoomIn")} shortcut={SHORTCUTS.zoomIn} onClick={p.onZoomIn}>
        <ZoomInIcon />
      </IconButton>
      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={p.fit === "width"}
            onPressedChange={() => p.onFit("width")}
            aria-label={t("viewer.fitWidth")}
            aria-keyshortcuts={ariaKeyshortcuts(SHORTCUTS.fitWidth, isMac)}
          >
            <MoveHorizontalIcon />
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>
          <LabelWithShortcut label={t("viewer.fitWidth")} combo={SHORTCUTS.fitWidth} />
        </TooltipContent>
      </Tooltip>

      <DarkPagesToggle />

      <h2 className="mx-3 hidden min-w-0 flex-1 truncate text-center text-sm font-medium lg:block">
        {p.title}
      </h2>
      <div className="ml-auto flex items-center gap-1">{p.children}</div>
    </div>
  );
}
