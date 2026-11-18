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
import { cn } from "@/lib/utils";
import { isMac } from "@/stores/selection";

import {
  HIGHLIGHTER_COLORS,
  NO_SELECTION,
  PEN_COLORS,
  useAnnotationStore,
  useAnnotationUi,
  useToolStore,
  type SaveStatus,
  type Tool,
} from "./store";
import { FontSizeBox } from "./font-size-box";
import { relayoutText } from "./text-layout";

const MOD = isMac ? "⌘" : "Ctrl+";

const TOOLS: { tool: Tool; label: string; key: string; icon: LucideIcon }[] = [
  { tool: "select", label: "Select", key: "V", icon: MousePointer2Icon },
  { tool: "pen", label: "Pen", key: "P", icon: PenLineIcon },
  { tool: "highlighter", label: "Highlighter", key: "H", icon: HighlighterIcon },
  { tool: "text", label: "Text box", key: "T", icon: TypeIcon },
  { tool: "rect", label: "Rectangle", key: "R", icon: SquareIcon },
  { tool: "ellipse", label: "Ellipse", key: "O", icon: CircleIcon },
  { tool: "line", label: "Line", key: "L", icon: MinusIcon },
  { tool: "arrow", label: "Arrow", key: "A", icon: ArrowUpRightIcon },
  { tool: "eraser", label: "Eraser", key: "E", icon: EraserIcon },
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
    saved: { icon: CheckIcon, text: "Saved", className: "text-muted-foreground" },
    pending: { icon: Loader2Icon, text: "Saving…", className: "text-muted-foreground [&_svg]:animate-spin" },
    saving: { icon: Loader2Icon, text: "Saving…", className: "text-muted-foreground [&_svg]:animate-spin" },
    error: { icon: CircleAlertIcon, text: "Not saved — retrying", className: "text-destructive" },
  }[status];
  const Icon = content.icon;
  return (
    <span
      className={cn("flex items-center gap-1 px-1 text-xs whitespace-nowrap", content.className)}
      aria-live="polite"
    >
      <Icon className="size-3.5" />
      <span className="hidden xl:inline">{content.text}</span>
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
    <div className="flex items-center gap-1">
      <ToggleGroup
        type="single"
        size="sm"
        value={settings.tool}
        onValueChange={(v) => v && settings.set({ tool: v as Tool })}
        aria-label="Annotation tool"
        className="gap-0.5"
      >
        {TOOLS.map(({ tool, label, key, icon: Icon }) => (
          <Tooltip key={tool}>
            <TooltipTrigger asChild>
              <ToggleGroupItem
                value={tool}
                aria-label={label}
                className="data-[state=on]:bg-selection data-[state=on]:text-selection-foreground"
              >
                <Icon />
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent>
              {label} <span className="ml-2 text-muted-foreground">{key}</span>
            </TooltipContent>
          </Tooltip>
        ))}
      </ToggleGroup>

      {fields && (
        <Popover>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Style">
                  <span
                    className="size-4 rounded-full ring-1 ring-black/20 ring-offset-1 ring-offset-background"
                    style={{ backgroundColor: selectionColor ?? currentColor }}
                  />
                </Button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>{selection.length ? "Style of selection" : "Style"}</TooltipContent>
          </Tooltip>
          <PopoverContent align="end" className="w-60 space-y-4">
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">Color</p>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Color">
                {fields.colors.map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={(selectionColor ?? currentColor) === c}
                    aria-label={c}
                    onClick={() => setColor(c)}
                    className="flex size-7 items-center justify-center rounded-full ring-1 ring-black/15 outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                <label className="relative flex size-7 cursor-pointer items-center justify-center overflow-hidden rounded-full bg-[conic-gradient(red,yellow,lime,cyan,blue,magenta,red)] ring-1 ring-black/15">
                  <span className="sr-only">Custom color</span>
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
                <p className="flex justify-between text-xs font-medium text-muted-foreground">
                  Width <span className="tabular-nums">{settings[fields.widthKey]} pt</span>
                </p>
                <Slider
                  min={fields.width[0]}
                  max={fields.width[1]}
                  step={0.5}
                  value={[settings[fields.widthKey]]}
                  onValueChange={([v]) => v !== undefined && settings.set({ [fields.widthKey]: v })}
                  aria-label="Width"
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
                Fill (translucent)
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
            aria-label="Undo"
            disabled={!canUndo}
            onClick={() => undo(docId)}
          >
            <Undo2Icon />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          Undo <span className="ml-2 text-muted-foreground">{MOD}Z</span>
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Redo"
            disabled={!canRedo}
            onClick={() => redo(docId)}
          >
            <Redo2Icon />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          Redo <span className="ml-2 text-muted-foreground">{isMac ? "⇧⌘Z" : "Ctrl+Y"}</span>
        </TooltipContent>
      </Tooltip>
      <StatusIndicator status={status} />
    </div>
  );
}
