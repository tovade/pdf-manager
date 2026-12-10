import { useMemo, useRef, useState, type PointerEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { penOutline, polygonPath } from "@/features/annotations/freehand";
import { t } from "@/lib/i18n";

import { SIGNATURE_WIDTH } from "./drawing";

type Stroke = [number, number, number][];

const PAD_WIDTH = 480;

interface SignaturePadProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Field width / height, so the pad has the field's shape. */
  aspect: number;
  /** Strokes already signed (x/y from 0 to 1). */
  initial: readonly (readonly [number, number, number])[][];
  onApply: (strokes: Stroke[]) => void;
}

function strokePath(
  s: readonly (readonly [number, number, number])[],
  height: number,
  width: number,
): string {
  const pad = s.map(([x, y, p]): [number, number, number] => [x * PAD_WIDTH, y * height, p]);
  return polygonPath(penOutline(pad, width));
}

/**
 * Draw a signature for a signature field. Visual only: it's drawn into the field like ink,
 * not a certified (cryptographic) digital signature.
 */
export function SignaturePad({ open, onOpenChange, aspect, initial, onApply }: SignaturePadProps) {
  const height = Math.round(Math.min(240, Math.max(120, PAD_WIDTH / Math.max(0.5, aspect))));
  const [strokes, setStrokes] = useState<Stroke[]>(() =>
    initial.map((s) => s.map((p) => [p[0], p[1], p[2]])),
  );
  const [current, setCurrent] = useState<Stroke | null>(null);
  const drawingRef = useRef(false);

  const point = (e: PointerEvent<SVGSVGElement>): [number, number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return [
      clamp((e.clientX - r.left) / r.width),
      clamp((e.clientY - r.top) / r.height),
      e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.5,
    ];
  };

  const width = height * SIGNATURE_WIDTH;
  const completedPaths = useMemo(
    () => strokes.map((s) => strokePath(s, height, width)),
    [strokes, height, width],
  );
  const currentPath = current ? strokePath(current, height, width) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[calc(480px+2rem)]">
        <DialogHeader>
          <DialogTitle>{t("forms.signature.title")}</DialogTitle>
          <DialogDescription>{t("forms.signature.description")}</DialogDescription>
        </DialogHeader>
        <svg
          className="touch-none rounded-md border bg-white"
          width={PAD_WIDTH}
          height={height}
          viewBox={`0 0 ${String(PAD_WIDTH)} ${String(height)}`}
          role="img"
          aria-label={t("forms.signature.pad")}
          style={{ cursor: "crosshair", maxWidth: "100%" }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drawingRef.current = true;
            setCurrent([point(e)]);
          }}
          onPointerMove={(e) => {
            if (!drawingRef.current) return;
            const p = point(e);
            setCurrent((c) => (c ? [...c, p] : c));
          }}
          onPointerUp={() => {
            drawingRef.current = false;
            if (current) setStrokes((s) => [...s, current]);
            setCurrent(null);
          }}
          onPointerCancel={() => {
            drawingRef.current = false;
            setCurrent(null);
          }}
        >
          <line
            x1={PAD_WIDTH * 0.06}
            x2={PAD_WIDTH * 0.94}
            y1={height * 0.78}
            y2={height * 0.78}
            stroke="#d1d5db"
            strokeDasharray="4 4"
          />
          {completedPaths.map((d, i) => (
            <path key={i} d={d} fill="#111827" />
          ))}
          {currentPath && <path d={currentPath} fill="#111827" />}
        </svg>
        <DialogFooter className="sm:justify-between">
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setStrokes([])} disabled={!strokes.length}>
              {t("common.clear")}
            </Button>
            {initial.length > 0 && (
              <Button
                variant="ghost"
                onClick={() => {
                  onApply([]);
                  onOpenChange(false);
                }}
              >
                {t("forms.signature.remove")}
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={!strokes.length}
              onClick={() => {
                onApply(strokes);
                onOpenChange(false);
              }}
            >
              {t("forms.signature.sign")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
