import {
  ArrowUpRightIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleIcon,
  EraserIcon,
  HighlighterIcon,
  Loader2Icon,
  MinusIcon,
  MousePointer2Icon,
  PenLineIcon,
  Redo2Icon,
  SquareIcon,
  StickyNoteIcon,
  TypeIcon,
  Undo2Icon,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Annotation, AnnotationPayload } from "@/lib/api";
import { redoDoc, undoDoc, useDocHistory } from "@/features/history/timeline";
import { ariaKeyshortcuts } from "@/features/shortcuts/keys";
import { LabelWithShortcut } from "@/features/shortcuts/shortcut-keys";
import { SHORTCUTS } from "@/features/shortcuts/shortcuts";
import { colorName, t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { isMac } from "@/stores/selection";

import {
  HIGHLIGHTER_COLORS,
  NO_SELECTION,
  NOTE_COLORS,
  PEN_COLORS,
  useAnnotationStore,
  useAnnotationUi,
  useToolStore,
  type SaveStatus,
  type Tool,
} from "./store";
import { FontSizeBox } from "./font-size-box";
import { relayoutText } from "./text-layout";

const TOOLS: { tool: Tool; key: string; icon: LucideIcon }[] = [
  { tool: "select", key: "V", icon: MousePointer2Icon },
  { tool: "pen", key: "P", icon: PenLineIcon },
  { tool: "highlighter", key: "H", icon: HighlighterIcon },
  { tool: "text", key: "T", icon: TypeIcon },
  { tool: "note", key: "N", icon: StickyNoteIcon },
  { tool: "rect", key: "R", icon: SquareIcon },
  { tool: "ellipse", key: "O", icon: CircleIcon },
  { tool: "line", key: "L", icon: MinusIcon },
  { tool: "arrow", key: "A", icon: ArrowUpRightIcon },
  { tool: "eraser", key: "E", icon: EraserIcon },
];

/** Which settings the style popover edits for a tool (or the selected item's kind). */
function styleFields(kind: Tool | AnnotationPayload["kind"]) {
  switch (kind) {
    case "pen":
      return { colorKey: "penColor", widthKey: "penWidth", colors: PEN_COLORS, width: [0.5, 12] } as const;
    case "highlighter":
      return {
        colorKey: "highlighterColor",
        widthKey: "highlighterWidth",
        colors: HIGHLIGHTER_COLORS,
        width: [4, 40],
      } as const;
    case "rect":
    case "ellipse":
    case "line":
    case "arrow":
      return {
        colorKey: "shapeColor",
        widthKey: "shapeWidth",
        colors: PEN_COLORS,
        width: [0.5, 12],
      } as const;
    case "text":
      return { colorKey: "textColor", widthKey: null, colors: PEN_COLORS, width: null } as const;
    case "note":
      return { colorKey: "noteColor", widthKey: null, colors: NOTE_COLORS, width: null } as const;
    default:
      return null;
  }
}

/** Applies a color to an annotation (keeping a shape's fill in sync with its stroke). */
function withColor(a: Annotation, color: string): Annotation {
  const p = a.payload;
  switch (p.kind) {
    case "rect":
    case "ellipse":
      return { ...a, payload: { ...p, stroke: color, fill: p.fill ? color + "33" : null } };
    default:
      return { ...a, payload: { ...p, color } };
  }
}

function StatusIndicator({ status }: { status: SaveStatus | undefined }) {
  if (!status) return null;
  const content = {
    saved: { icon: CheckIcon, text: t("annotations.status.saved"), className: "text-muted-foreground" },
    pending: {
      icon: Loader2Icon,
      text: t("annotations.status.saving"),
      className: "text-muted-foreground [&_svg]:animate-spin",
    },
    saving: {
      icon: Loader2Icon,
      text: t("annotations.status.saving"),
      className: "text-muted-foreground [&_svg]:animate-spin",
    },
    error: { icon: CircleAlertIcon, text: t("annotations.status.error"), className: "text-destructive" },
  }[status];
  const Icon = content.icon;
  return (
    <span
      className={cn("flex items-center gap-1 px-1 text-xs whitespace-nowrap", content.className)}
      role="status"
    >
      <Icon className="size-3.5" aria-hidden />
      {/* On a crowded single-row toolbar only the icon shows; screen readers always get the text. */}
      <span className="@[78rem]:sr-only @[90rem]:not-sr-only">{content.text}</span>
    </span>
  );
}

export function AnnotationToolbar({ docId }: { docId: string }) {
  const settings = useToolStore();
  const status = useAnnotationStore((s) => s.docs[docId]?.status);
  const canUndo = useDocHistory((s) => (s.docs[docId]?.undo.length ?? 0) > 0);
  const canRedo = useDocHistory((s) => (s.docs[docId]?.redo.length ?? 0) > 0);
  const { commit } = useAnnotationStore.getState();
  const [undo, redo] = [undoDoc, redoDoc];
  const selectedIds = useAnnotationUi((s) => (s.docId === docId ? s.selected : NO_SELECTION));
  const items = useAnnotationStore((s) => s.docs[docId]?.items);
  const selection = selectedIds.flatMap((id) => (items?.[id] ? [items[id]] : []));

  // The style popover edits the selection (if any) or the active tool's defaults.
  const styleKind = selection[0]?.payload.kind ?? settings.tool;
  const fields = styleFields(styleKind);
  const currentColor = fields ? settings[fields.colorKey] : "#000000";
  const selectionColor = selection[0]
    ? (() => {
        const p = selection[0].payload;
        return p.kind === "rect" || p.kind === "ellipse" ? p.stroke : p.color;
      })()
    : null;

  const setColor = (color: string) => {
    if (!fields) return;
    settings.set({ [fields.colorKey]: color });
    if (selection.length)
      commit(
        docId,
        selection.map((a) => ({ id: a.id, before: a, after: withColor(a, color) })),
      );
  };

  // Font size: the selected text boxes' shared size (null if mixed), else the default for new boxes.
  const selectedTexts = selection.filter((a) => a.payload.kind === "text");
  const textSizes = new Set(selectedTexts.map((a) => (a.payload.kind === "text" ? a.payload.fontSize : 0)));
  const fontSizeValue = selectedTexts.length
    ? textSizes.size === 1
      ? ([...textSizes][0] ?? null)
      : null
    : settings.fontSize;

  const setFontSize = (fontSize: number) => {
    // Also the remembered size for the next new text box.
    settings.set({ fontSize });
    const changed = selectedTexts.flatMap((a) =>
      a.payload.kind === "text" && a.payload.fontSize !== fontSize
        ? [{ id: a.id, before: a, after: { ...a, payload: relayoutText({ ...a.payload, fontSize }) } }]
        : [],
    );
    if (changed.length) commit(docId, changed);
  };

  return (
    <div className="flex flex-wrap items-center gap-1">
      <ToggleGroup
        type="single"
        size="sm"
        value={settings.tool}
        onValueChange={(v) => v && settings.set({ tool: v as Tool })}
        aria-label={t("annotations.toolGroup")}
        className="gap-0.5"
      >
        {TOOLS.map(({ tool, key, icon: Icon }) => {
          const label = t(`annotations.tools.${tool}`);
          return (
            <Tooltip key={tool}>
              <TooltipTrigger asChild>
                <ToggleGroupItem
                  value={tool}
                  aria-label={label}
                  aria-keyshortcuts={key}
                  className="data-[state=on]:bg-selection data-[state=on]:text-selection-foreground"
                >
                  <Icon />
                </ToggleGroupItem>
              </TooltipTrigger>
              <TooltipContent>
                <LabelWithShortcut label={label} combo={[key]} />
              </TooltipContent>
            </Tooltip>
          );
        })}
      </ToggleGroup>

      {fields && (
        <Popover>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("annotations.styleWithColor", {
                    color: colorName(selectionColor ?? currentColor),
                  })}
                >
                  <span
                    className="size-4 rounded-full ring-1 ring-black/20 ring-offset-1 ring-offset-background"
                    data-color-swatch
                    style={{ backgroundColor: selectionColor ?? currentColor }}
                    aria-hidden
                  />
                </Button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>
              {selection.length ? t("annotations.styleOfSelection") : t("annotations.style")}
            </TooltipContent>
          </Tooltip>
          <PopoverContent align="end" className="w-60 space-y-4">
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground" aria-hidden>
                {t("common.color")}
              </p>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("common.color")}>
                {fields.colors.map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={(selectionColor ?? currentColor) === c}
                    aria-label={colorName(c)}
                    title={colorName(c)}
                    onClick={() => setColor(c)}
                    className="flex size-7 items-center justify-center rounded-full ring-1 ring-black/15 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    data-color-swatch
                    style={{ backgroundColor: c }}
                  >
                    {(selectionColor ?? currentColor) === c && (
                      <CheckIcon
                        className={cn(
                          "size-4",
                          c === "#ffffff" || c === "#facc15" ? "text-black" : "text-white",
                        )}
                      />
                    )}
                  </button>
                ))}
                <label className="relative flex size-7 cursor-pointer items-center justify-center overflow-hidden rounded-full bg-[conic-gradient(red,yellow,lime,cyan,blue,magenta,red)] ring-1 ring-black/15 has-focus-visible:ring-2 has-focus-visible:ring-ring">
                  <span className="sr-only">{t("annotations.customColor")}</span>
                  <input
                    type="color"
                    value={selectionColor ?? currentColor}
                    onChange={(e) => setColor(e.target.value)}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  />
                </label>
              </div>
            </div>
            {fields.widthKey && (
              <div className="space-y-2">
                <p className="flex justify-between text-xs font-medium text-muted-foreground" aria-hidden>
                  {t("common.width")}
                  <span className="tabular-nums">
                    {t("annotations.widthValue", { width: settings[fields.widthKey] })}
                  </span>
                </p>
                <Slider
                  min={fields.width[0]}
                  max={fields.width[1]}
                  step={0.5}
                  value={[settings[fields.widthKey]]}
                  onValueChange={([v]) => v !== undefined && settings.set({ [fields.widthKey]: v })}
                  aria-label={t("common.width")}
                  aria-valuetext={t("annotations.widthValue", { width: settings[fields.widthKey] })}
                />
              </div>
            )}
            {(styleKind === "rect" || styleKind === "ellipse") && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.shapeFill}
                  onChange={(e) => settings.set({ shapeFill: e.target.checked })}
                  className="size-4 accent-primary"
                />
                {t("annotations.fill")}
              </label>
            )}
          </PopoverContent>
        </Popover>
      )}

      {styleKind === "text" && <FontSizeBox value={fontSizeValue} onChange={setFontSize} />}

      <Separator orientation="vertical" className="mx-1 h-5" />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("annotations.undo")}
            aria-keyshortcuts={ariaKeyshortcuts(SHORTCUTS.undo, isMac)}
            disabled={!canUndo}
            onClick={() => undo(docId)}
          >
            <Undo2Icon />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          <LabelWithShortcut label={t("annotations.undo")} combo={SHORTCUTS.undo} />
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("annotations.redo")}
            aria-keyshortcuts={ariaKeyshortcuts(SHORTCUTS.redo, isMac)}
            disabled={!canRedo}
            onClick={() => redo(docId)}
          >
            <Redo2Icon />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          <LabelWithShortcut label={t("annotations.redo")} combo={SHORTCUTS.redo} />
        </TooltipContent>
      </Tooltip>
      <StatusIndicator status={status} />
    </div>
  );
}
