import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import type { Annotation } from "@/lib/api";
import { t } from "@/lib/i18n";

import type { PageBox } from "./geometry";
import { textDisplayRect } from "./shapes";
import { canvasMeasure, layoutTextBox, LINE_HEIGHT, TEXT_FONT_FAMILY, TEXT_PADDING } from "./text-layout";

export interface TextEdit {
  annotation: Annotation;
  /** True for a box being created (cancelling an empty one adds nothing to history). */
  isNew: boolean;
}

const stop = (e: SyntheticEvent) => e.stopPropagation();

/**
 * In-place editor for a text annotation, positioned over the page in CSS px. Uses the same
 * font and metrics as the rendered text so the layout doesn't jump when editing ends.
 * Blur, Esc or ⌘/Ctrl+Enter finish editing; Enter inserts a newline.
 */
export function TextEditor({
  edit,
  box,
  scale,
  onDone,
}: {
  edit: TextEdit;
  box: PageBox;
  scale: number;
  onDone: (text: string) => void;
}) {
  const p = edit.annotation.payload;
  const initial = p.kind === "text" ? p.text : "";
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  if (p.kind !== "text") return null;
  const rect = textDisplayRect(box, p);
  const { height } = layoutTextBox(text, p.width, p.fontSize, canvasMeasure(p.fontSize));

  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone(text);
  };

  return (
    <textarea
      ref={ref}
      value={text}
      aria-label={t("annotations.textEditor")}
      spellCheck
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
      className="absolute z-10 resize-none overflow-hidden rounded-[2px] bg-white/70 outline-2 outline-primary outline-dashed select-text"
      style={{
        left: rect.x * scale,
        top: rect.y * scale,
        width: p.width * scale,
        height: Math.max(height, rect.height) * scale,
        padding: TEXT_PADDING * scale,
        fontFamily: `"${TEXT_FONT_FAMILY}", sans-serif`,
        fontSize: p.fontSize * scale,
        lineHeight: LINE_HEIGHT,
        color: p.color,
      }}
    />
  );
}
