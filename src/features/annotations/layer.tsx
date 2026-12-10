import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import type { Annotation, AnnotationPayload } from "@/lib/api";
import { t } from "@/lib/i18n";
import { CSS_PER_PT } from "@/features/viewer/layout";
import type { PageInfo } from "@/features/viewer/pdf";

import { penOutline, simplify, type StrokePoint } from "./freehand";
import {
  displaySize,
  displayToUser,
  rectFromPoints,
  snap45,
  squareFrom,
  userRectToDisplay,
  userToDisplay,
  userToDisplayMatrix,
  type PageBox,
  type Point,
  type Rect,
} from "./geometry";
import { nextZ, type Change } from "./history";
import { NoteCard, NoteEditor } from "./note-editor";
import { DisplayNote, DisplayText, UserSpaceShape } from "./render";
import {
  displayBounds,
  displayDeltaToUser,
  dragHandle,
  HANDLES,
  handlePosition,
  hitTest,
  isCorner,
  placeText,
  resizeShape,
  scaleTextFromCorner,
  textDisplayRect,
  translate,
  type Handle,
} from "./shapes";
import { NO_SELECTION, useAnnotationStore, useAnnotationUi, useToolStore, type Tool } from "./store";
import { TextEditor, type TextEdit } from "./text-editor";
import { ensureTextFont, MIN_TEXT_WIDTH, relayoutText } from "./text-layout";

/** Pick-up distance around thin strokes, in CSS px. */
const HIT_TOLERANCE_PX = 5;
const HANDLE_PX = 8;
const NEW_TEXT_WIDTH = 220;
const NO_ITEMS: readonly Annotation[] = Object.freeze([]);

type Gesture =
  | { kind: "draw"; tool: Tool; start: Point; points: StrokePoint[] }
  | { kind: "move"; start: Point; originals: Annotation[] }
  | { kind: "resize"; start: Point; original: Annotation; rect: Rect; handle: Handle }
  | { kind: "endpoint"; original: Annotation; end: 1 | 2 }
  | { kind: "erase"; erased: Map<string, Annotation> };

const CURSORS: Record<Tool, string> = {
  select: "default",
  pen: "crosshair",
  highlighter: "crosshair",
  text: "text",
  note: "copy",
  rect: "crosshair",
  ellipse: "crosshair",
  line: "crosshair",
  arrow: "crosshair",
  eraser: "cell",
};

interface AnnotationLayerProps {
  docId: string;
  pageIndex: number;
  info: PageInfo;
  zoom: number;
}

export const AnnotationLayer = memo(function AnnotationLayer({
  docId,
  pageIndex,
  info,
  zoom,
}: AnnotationLayerProps) {
  const box: PageBox = useMemo(
    () => ({ view: info.view, rotation: info.rotation }),
    [info.view, info.rotation],
  );
  const size = displaySize(box);
  const scale = CSS_PER_PT * zoom;
  const matrix = userToDisplayMatrix(box);

  const loaded = useAnnotationStore((s) => s.docs[docId] !== undefined);
  const items = useAnnotationStore((s) => s.docs[docId]?.byPage[pageIndex] ?? NO_ITEMS);
  const commit = useAnnotationStore((s) => s.commit);
  const tool = useToolStore((s) => s.tool);
  const selected = useAnnotationUi((s) => (s.docId === docId ? s.selected : NO_SELECTION));
  const select = useAnnotationUi((s) => s.select);

  const svgRef = useRef<SVGSVGElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [draft, setDraft] = useState<AnnotationPayload | null>(null);
  const [preview, setPreview] = useState<Record<string, Annotation> | null>(null);
  /** Items being erased by the current eraser drag (hidden until committed). */
  const [erasing, setErasing] = useState<ReadonlySet<string> | null>(null);
  const [textEdit, setTextEdit] = useState<TextEdit | null>(null);

  useEffect(() => {
    void ensureTextFont();
  }, []);

  const shown =
    preview || erasing
      ? (preview ? items.map((a) => preview[a.id] ?? a) : items).filter((a) => !erasing?.has(a.id))
      : items;
  const selectedOnPage = selected.length ? shown.filter((a) => selected.includes(a.id)) : NO_ITEMS;

  if (!loaded) return null;

  const settings = () => useToolStore.getState();
  const tolerance = HIT_TOLERANCE_PX / scale;

  const displayPointFromRect = (
    rect: DOMRect | undefined,
    e: { clientX: number; clientY: number },
  ): [number, number] => (rect ? [(e.clientX - rect.left) / scale, (e.clientY - rect.top) / scale] : [0, 0]);
  const displayPoint = (e: { clientX: number; clientY: number }): [number, number] =>
    displayPointFromRect(svgRef.current?.getBoundingClientRect(), e);
  const userPoint = (e: { clientX: number; clientY: number }) => displayToUser(box, displayPoint(e));

  const topHit = (p: Point) => {
    for (let i = shown.length - 1; i >= 0; i--) {
      const a = shown[i];
      if (a && hitTest(a.payload, box, p, tolerance)) return a;
    }
    return undefined;
  };

  const newAnnotation = (payload: AnnotationPayload): Annotation => {
    const doc = useAnnotationStore.getState().docs[docId];
    return {
      id: crypto.randomUUID(),
      documentId: docId,
      pageIndex,
      zIndex: doc ? nextZ(doc, pageIndex) : 0,
      payload,
    };
  };

  const changes = (pairs: [Annotation, Annotation | null][]): Change[] =>
    pairs.map(([before, after]) => ({ id: before.id, before, after }));

  /** Builds the in-progress payload for a drawing gesture. */
  const draftFor = (
    g: Extract<Gesture, { kind: "draw" }>,
    current: Point,
    shift: boolean,
  ): AnnotationPayload | null => {
    const s = settings();
    switch (g.tool) {
      case "pen":
        return {
          kind: "pen",
          points: g.points,
          color: s.penColor,
          width: s.penWidth,
          outline: penOutline(g.points, s.penWidth),
        };
      case "highlighter":
        return {
          kind: "highlighter",
          points: g.points,
          color: s.highlighterColor,
          width: s.highlighterWidth,
        };
      case "rect":
      case "ellipse": {
        // Constrain in display space so "square" means square on screen.
        const a = userToDisplay(box, g.start);
        let b = userToDisplay(box, current);
        if (shift) b = squareFrom(a, b);
        const r = rectFromPoints(displayToUser(box, a), displayToUser(box, b));
        return {
          kind: g.tool,
          ...r,
          stroke: s.shapeColor,
          fill: s.shapeFill ? s.shapeColor + "33" : null,
          strokeWidth: s.shapeWidth,
        };
      }
      case "line":
      case "arrow": {
        const end = shift
          ? displayToUser(box, snap45(userToDisplay(box, g.start), userToDisplay(box, current)))
          : current;
        return {
          kind: g.tool,
          x1: g.start[0],
          y1: g.start[1],
          x2: end[0],
          y2: end[1],
          color: s.shapeColor,
          width: s.shapeWidth,
        };
      }
      default:
        return null;
    }
  };

  const startTextEdit = (annotation: Annotation, isNew: boolean) => {
    select(docId, [annotation.id]);
    setTextEdit({ annotation, isNew });
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || textEdit) return;
    const p = userPoint(e);
    const capture = () => e.currentTarget.setPointerCapture(e.pointerId);

    if (tool === "select") {
      const hit = topHit(p);
      if (!hit) {
        select(docId, []);
        return;
      }
      const ids = e.shiftKey
        ? selected.includes(hit.id)
          ? selected.filter((id) => id !== hit.id)
          : [...selected, hit.id]
        : selected.includes(hit.id)
          ? selected
          : [hit.id];
      select(docId, ids);
      gesture.current = {
        kind: "move",
        start: displayPoint(e),
        originals: shown.filter((a) => ids.includes(a.id)),
      };
      capture();
      return;
    }
    if (tool === "eraser") {
      const erased = new Map<string, Annotation>();
      const hit = topHit(p);
      if (hit) erased.set(hit.id, hit);
      gesture.current = { kind: "erase", erased };
      setErasing(new Set(erased.keys()));
      capture();
      return;
    }
    if (tool === "note") {
      e.preventDefault();
      startTextEdit(
        newAnnotation({ kind: "note", x: p[0], y: p[1], text: "", color: settings().noteColor }),
        true,
      );
      return;
    }
    if (tool === "text") {
      e.preventDefault();
      const s = settings();
      const [dx, dy] = displayPoint(e);
      const width = Math.min(NEW_TEXT_WIDTH, Math.max(MIN_TEXT_WIDTH * 2, size.width - dx - 8));
      const [ux, uy] = displayToUser(box, [dx, dy - s.fontSize * 0.6]);
      const payload = relayoutText({
        kind: "text",
        x: ux,
        y: uy,
        width,
        height: 0,
        text: "",
        fontSize: s.fontSize,
        color: s.textColor,
        lines: [""],
        rotation: info.rotation,
      });
      startTextEdit(newAnnotation(payload), true);
      return;
    }
    // Drawing tools.
    const g: Gesture = { kind: "draw", tool, start: p, points: [[p[0], p[1], pressureOf(e)]] };
    gesture.current = g;
    setDraft(draftFor(g, p, e.shiftKey));
    capture();
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "draw") {
      const rect = svgRef.current?.getBoundingClientRect();
      if (g.tool === "pen" || g.tool === "highlighter") {
        // Coalesced events give smooth strokes even when moves arrive faster than frames.
        const events = e.nativeEvent.getCoalescedEvents();
        for (const ev of events.length ? events : [e.nativeEvent]) {
          const [x, y] = displayToUser(box, displayPointFromRect(rect, ev));
          g.points.push([x, y, pressureOf(ev)]);
        }
      }
      setDraft(draftFor(g, displayToUser(box, displayPointFromRect(rect, e)), e.shiftKey));
    } else if (g.kind === "move") {
      const [cx, cy] = displayPoint(e);
      const [du, dv] = displayDeltaToUser(box, [cx - g.start[0], cy - g.start[1]]);
      setPreview(
        Object.fromEntries(g.originals.map((a) => [a.id, { ...a, payload: translate(a.payload, du, dv) }])),
      );
    } else if (g.kind === "resize") {
      const [cx, cy] = displayPoint(e);
      const rect = dragHandle(g.rect, g.handle, cx - g.start[0], cy - g.start[1], MIN_TEXT_WIDTH / 2);
      const payload = g.original.payload;
      let next: AnnotationPayload = payload;
      if (payload.kind === "rect" || payload.kind === "ellipse") next = resizeShape(payload, box, rect);
      else if (payload.kind === "text" && isCorner(g.handle))
        // Corners scale the text (font size + width); sides only change the wrap width.
        next = relayoutText(
          scaleTextFromCorner(payload, box, g.rect, g.handle, cx - g.start[0], cy - g.start[1]),
        );
      else if (payload.kind === "text")
        next = relayoutText(
          placeText(payload, box, { ...rect, width: Math.max(MIN_TEXT_WIDTH, rect.width) }),
        );
      setPreview({ [g.original.id]: { ...g.original, payload: next } });
    } else if (g.kind === "endpoint") {
      const [x, y] = userPoint(e);
      const payload = g.original.payload;
      if (payload.kind === "line" || payload.kind === "arrow") {
        const next = g.end === 1 ? { ...payload, x1: x, y1: y } : { ...payload, x2: x, y2: y };
        setPreview({ [g.original.id]: { ...g.original, payload: next } });
      }
    } else {
      const hit = topHit(userPoint(e));
      if (hit && !g.erased.has(hit.id)) {
        g.erased.set(hit.id, hit);
        setErasing(new Set(g.erased.keys()));
      }
    }
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.kind === "draw") {
      const payload = draftFor(g, userPoint(e), e.shiftKey);
      setDraft(null);
      if (!payload) return;
      const b = displayBounds(payload, box);
      const tooSmall =
        payload.kind === "pen" || payload.kind === "highlighter"
          ? false
          : Math.max(b.width, b.height) -
              (payload.kind === "line" || payload.kind === "arrow" ? payload.width : 0) <
            3;
      if (tooSmall) return;
      let final = payload;
      if (final.kind === "pen") {
        const points = simplify(final.points, 0.4 / zoom);
        final = { ...final, points, outline: penOutline(points, final.width) };
      } else if (final.kind === "highlighter") {
        final = { ...final, points: simplify(final.points, 0.8 / zoom) };
      }
      const created = newAnnotation(final);
      commit(docId, [{ id: created.id, before: null, after: created }]);
      return;
    }
    if (g.kind === "erase") {
      setErasing(null);
      if (g.erased.size) commit(docId, changes([...g.erased.values()].map((a) => [a, null])));
      select(docId, []);
      return;
    }
    const finalPreview = preview;
    setPreview(null);
    if (!finalPreview) return;
    const before = g.kind === "move" ? g.originals : [g.original];
    commit(docId, changes(before.map((a) => [a, finalPreview[a.id] ?? a])));
    // Remember a size picked by corner-scaling a text box for the next new one.
    if (g.kind === "resize") {
      const p = finalPreview[g.original.id]?.payload;
      if (
        p?.kind === "text" &&
        g.original.payload.kind === "text" &&
        p.fontSize !== g.original.payload.fontSize
      )
        useToolStore.getState().set({ fontSize: p.fontSize });
    }
  };

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (tool !== "select" || textEdit) return;
    const hit = topHit(userPoint(e));
    if (hit?.payload.kind === "text" || hit?.payload.kind === "note") startTextEdit(hit, false);
  };

  const startHandleDrag = (e: ReactPointerEvent, a: Annotation, handle: Handle | 1 | 2) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    if (handle === 1 || handle === 2) {
      gesture.current = { kind: "endpoint", original: a, end: handle };
      return;
    }
    const p = a.payload;
    const rect =
      p.kind === "text"
        ? textDisplayRect(box, p)
        : p.kind === "rect" || p.kind === "ellipse"
          ? userRectToDisplay(box, p)
          : null;
    if (rect) gesture.current = { kind: "resize", start: displayPoint(e), original: a, rect, handle };
  };

  const finishTextEdit = (text: string, edit: TextEdit) => {
    setTextEdit(null);
    const p = edit.annotation.payload;
    if (p.kind === "note") {
      const comment = text.trim();
      // An empty new note is a cancelled one; an existing note keeps its icon.
      if (edit.isNew && !comment) {
        select(docId, []);
        return;
      }
      if (comment !== p.text) {
        const next = { ...edit.annotation, payload: { ...p, text: comment } };
        commit(docId, [{ id: next.id, before: edit.isNew ? null : edit.annotation, after: next }]);
      }
      select(docId, [edit.annotation.id]);
      if (edit.isNew) useToolStore.getState().set({ tool: "select" });
      return;
    }
    if (p.kind !== "text") return;
    const trimmed = text.replace(/\s+$/, "");
    if (!trimmed) {
      if (!edit.isNew) commit(docId, changes([[edit.annotation, null]]));
      select(docId, []);
      return;
    }
    const next = { ...edit.annotation, payload: relayoutText({ ...p, text: trimmed }) };
    commit(docId, [{ id: next.id, before: edit.isNew ? null : edit.annotation, after: next }]);
    select(docId, [next.id]);
    // Back to the select tool after placing text, like most editors.
    if (edit.isNew) useToolStore.getState().set({ tool: "select" });
  };

  const handleSize = HANDLE_PX / scale;
  const editingId = textEdit?.annotation.id;

  return (
    <>
      <svg
        ref={svgRef}
        className="absolute inset-0 overflow-visible"
        width={size.width * scale}
        height={size.height * scale}
        viewBox={`0 0 ${size.width} ${size.height}`}
        style={{ cursor: CURSORS[tool], touchAction: tool === "select" ? "auto" : "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
        aria-label={t("annotations.layer", { number: pageIndex + 1 })}
        role="group"
      >
        <g transform={`matrix(${matrix.join(" ")})`}>
          {shown.map((a) => (
            <UserSpaceShape key={a.id} payload={a.payload} />
          ))}
          {draft && <UserSpaceShape payload={draft} />}
        </g>
        {shown.map((a) =>
          a.payload.kind === "text" && a.id !== editingId ? (
            <DisplayText key={a.id} payload={a.payload} box={box} />
          ) : a.payload.kind === "note" ? (
            <DisplayNote key={a.id} payload={a.payload} box={box} />
          ) : null,
        )}
        {textEdit?.isNew && textEdit.annotation.payload.kind === "note" && (
          <DisplayNote payload={textEdit.annotation.payload} box={box} />
        )}

        {!textEdit &&
          selectedOnPage.map((a) => {
            const b = displayBounds(a.payload, box);
            const p = a.payload;
            return (
              <g key={`sel-${a.id}`}>
                <rect
                  x={b.x}
                  y={b.y}
                  width={b.width}
                  height={b.height}
                  fill="none"
                  stroke="var(--color-primary)"
                  strokeWidth={1 / scale}
                  strokeDasharray={`${4 / scale} ${3 / scale}`}
                  pointerEvents="none"
                />
                {selectedOnPage.length === 1 && (p.kind === "line" || p.kind === "arrow")
                  ? ([1, 2] as const).map((end) => {
                      const [hx, hy] = userToDisplay(box, end === 1 ? [p.x1, p.y1] : [p.x2, p.y2]);
                      return (
                        <circle
                          key={end}
                          cx={hx}
                          cy={hy}
                          r={handleSize / 2 + 1 / scale}
                          className="cursor-move fill-background stroke-primary"
                          strokeWidth={1.5 / scale}
                          onPointerDown={(e) => startHandleDrag(e, a, end)}
                        />
                      );
                    })
                  : selectedOnPage.length === 1 &&
                      (p.kind === "rect" || p.kind === "ellipse" || p.kind === "text")
                    ? (p.kind === "text" ? (["nw", "ne", "se", "sw", "w", "e"] as Handle[]) : HANDLES).map(
                        (h) => {
                          const r = p.kind === "text" ? textDisplayRect(box, p) : userRectToDisplay(box, p);
                          const [hx, hy] = handlePosition(r, h);
                          return (
                            <rect
                              key={h}
                              x={hx - handleSize / 2}
                              y={hy - handleSize / 2}
                              width={handleSize}
                              height={handleSize}
                              className="fill-background stroke-primary"
                              strokeWidth={1.5 / scale}
                              style={{ cursor: `${h}-resize` }}
                              onPointerDown={(e) => startHandleDrag(e, a, h)}
                            />
                          );
                        },
                      )
                    : null}
              </g>
            );
          })}
      </svg>
      {!textEdit && selectedOnPage.length === 1 && selectedOnPage[0]?.payload.kind === "note" && (
        <NoteCard
          payload={selectedOnPage[0].payload}
          box={box}
          scale={scale}
          pageWidth={size.width * scale}
        />
      )}
      {textEdit?.annotation.payload.kind === "note" && (
        <NoteEditor
          key={textEdit.annotation.id}
          annotation={textEdit.annotation}
          box={box}
          scale={scale}
          pageWidth={size.width * scale}
          onDone={(text) => finishTextEdit(text, textEdit)}
        />
      )}
      {textEdit?.annotation.payload.kind === "text" && (
        <TextEditor
          key={textEdit.annotation.id}
          edit={textEdit}
          box={box}
          scale={scale}
          onDone={(text) => finishTextEdit(text, textEdit)}
        />
      )}
    </>
  );
});

function pressureOf(e: { pressure: number; pointerType: string }): number {
  // Mice report 0.5 while pressed; pens/touch report real pressure (0 = unsupported).
  if (e.pointerType === "mouse" || e.pressure === 0) return 0.5;
  return Math.max(0.05, Math.min(1, e.pressure));
}
