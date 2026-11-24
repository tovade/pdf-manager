import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import type { Annotation } from "@/lib/api";
import { t } from "@/lib/i18n";

import type { PageBox } from "./geometry";
import { noteDisplayRect, type PayloadOf } from "./shapes";

/** Width of a note's comment card, in CSS px (it doesn't scale with zoom). */
const CARD_PX = 220;
const GAP_PX = 6;

const stop = (e: SyntheticEvent) => e.stopPropagation();

/** CSS position of a note's comment card: beside the icon, flipped left near the page edge. */
function cardPosition(p: PayloadOf<"note">, box: PageBox, scale: number, pageWidth: number) {
  const r = noteDisplayRect(box, p);
  const right = (r.x + r.width) * scale + GAP_PX;
  const left = right + CARD_PX > pageWidth ? Math.max(0, r.x * scale - GAP_PX - CARD_PX) : right;
  return { left, top: Math.max(0, r.y * scale), width: CARD_PX };
}

const CARD_CLASS =
  "absolute z-10 rounded-md border border-black/15 bg-amber-50 p-2 text-sm text-neutral-900 shadow-lg";

/** Read-only comment card shown while a note is selected. */
export function NoteCard({
  payload,
  box,
  scale,
  pageWidth,
}: {
  payload: PayloadOf<"note">;
  box: PageBox;
  scale: number;
  pageWidth: number;
}) {
  return (
    <div
      className={`${CARD_CLASS} pointer-events-none max-h-48 overflow-hidden break-words whitespace-pre-wrap`}
      style={cardPosition(payload, box, scale, pageWidth)}
    >
      {payload.text || <span className="text-neutral-500 italic">{t("annotations.emptyNote")}</span>}
    </div>
  );
}

/**
 * Editor for a note's comment, beside its icon. Blur, Esc or ⌘/Ctrl+Enter finish editing;
 * Enter inserts a newline.
 */
export function NoteEditor({
  annotation,
  box,
  scale,
  pageWidth,
  onDone,
}: {
  annotation: Annotation;
  box: PageBox;
  scale: number;
  pageWidth: number;
  onDone: (text: string) => void;
}) {
  const p = annotation.payload;
  const [text, setText] = useState(p.kind === "note" ? p.text : "");
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  if (p.kind !== "note") return null;

  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone(text);
  };

  return (
    <textarea
      ref={ref}
      value={text}
      aria-label={t("annotations.noteEditor")}
      placeholder={t("annotations.notePlaceholder")}
      spellCheck
      rows={5}
      onChange={(e) => setText(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          finish();
        }
      }}
      onPointerDown={stop}
      onDoubleClick={stop}
      className={`${CARD_CLASS} resize-none outline-2 outline-primary select-text placeholder:text-neutral-500`}
      style={cardPosition(p, box, scale, pageWidth)}
    />
  );
}
