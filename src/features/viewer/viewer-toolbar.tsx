import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MoveHorizontalIcon,
  GalleryVerticalEndIcon,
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
  className,
  children,
}: {
  label: string;
  shortcut?: Combo;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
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
          className={className}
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
    <div className="flex shrink-0 items-center gap-1.5 text-sm whitespace-nowrap">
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
          className="hidden @xl:inline-flex"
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
  /** Annotation tools: beside the other controls when there's room, else on a row of their own. */
  annotate?: ReactNode;
  /** Document actions (panels, find, export), kept on the first row at the right. */
  children?: ReactNode;
}

/*
 * Layout by toolbar width (container queries, so the library sidebar counts):
 * - ≥ 78rem: one row (navigation, annotation tools, actions), title from 90rem.
 * - narrower: navigation and actions on the first row, annotation tools on a second one.
 * - narrower still: zoom buttons, fit width and dark pages hide (zoom menu and theme menu
 *   still have them), and groups wrap rather than scroll out of sight.
 */

export function ViewerToolbar(p: ViewerToolbarProps) {
  return (
    <div
      role="toolbar"
      aria-label={t("viewer.toolbar")}
      onKeyDown={toolbarKeyDown}
      className="@container shrink-0 border-b bg-background"
    >
      <div className="flex min-h-11 flex-wrap items-center gap-x-1 gap-y-1 px-2 py-1.5 [&_button]:shrink-0">
        <div className="order-1 flex shrink-0 items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Toggle
                size="sm"
                pressed={p.showThumbnails}
                onPressedChange={p.onToggleThumbnails}
                aria-label={t("viewer.thumbnails")}
              >
                <GalleryVerticalEndIcon />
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

          <IconButton
            label={t("viewer.zoomOut")}
            shortcut={SHORTCUTS.zoomOut}
            onClick={p.onZoomOut}
            className="hidden @2xl:inline-flex"
          >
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
          <IconButton
            label={t("viewer.zoomIn")}
            shortcut={SHORTCUTS.zoomIn}
            onClick={p.onZoomIn}
            className="hidden @2xl:inline-flex"
          >
            <ZoomInIcon />
          </IconButton>
          <Tooltip>
            <TooltipTrigger asChild>
              <Toggle
                size="sm"
                className="hidden @xl:inline-flex"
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
        </div>

        <h2 className="order-2 mx-3 hidden min-w-0 flex-1 truncate text-center text-sm font-medium @[90rem]:block">
          {p.title}
        </h2>

        {p.annotate && (
          <div className="order-4 -mx-2 flex basis-[calc(100%+1rem)] flex-wrap items-center gap-1 border-t px-2 pt-1.5 @[78rem]:order-3 @[78rem]:mx-0 @[78rem]:ml-auto @[78rem]:basis-auto @[78rem]:border-t-0 @[78rem]:px-0 @[78rem]:pt-0">
            {p.annotate}
          </div>
        )}

        <div className="order-3 ml-auto flex shrink-0 items-center gap-1 @[78rem]:order-4 @[78rem]:ml-0">
          {p.children}
        </div>
      </div>
    </div>
  );
}
