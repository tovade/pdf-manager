import { memo, useEffect, useMemo, useState, type CSSProperties } from "react";

import type { FormValue } from "@/lib/api";
import { displaySize, userToDisplayMatrix, type PageBox } from "@/features/annotations/geometry";
import { DisplayText, UserSpaceShape } from "@/features/annotations/render";
import { useToolStore } from "@/features/annotations/store";
import { canvasMeasure, ensureTextFont, LINE_HEIGHT, TEXT_PADDING } from "@/features/annotations/text-layout";
import { CSS_PER_PT } from "@/features/viewer/layout";
import type { PageInfo } from "@/features/viewer/pdf";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { acceptsKeystroke } from "./acrobat";
import { changeFields, setFieldValue } from "./autosave";
import { textLayout, widgetDisplayRect, widgetDrawing } from "./drawing";
import {
  optionIndices,
  resetTargets,
  type FieldWidget,
  type FontFamily,
  type FormField,
  type ResetButton,
} from "./fields";
import { SignaturePad } from "./signature-pad";
import { fieldValue, useFormStore } from "./store";

interface Placed {
  key: string;
  field: FormField;
  widget: FieldWidget;
}

/** True once the annotation font is loaded (measuring needs it). */
function useFontReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void ensureTextFont().then(() => {
      if (alive) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  return ready;
}

/**
 * Drawn signatures (pdf.js draws every other kind of value itself, in the PDF's own look,
 * see storage.ts). Drawn exactly as the export draws them.
 */
function FormDrawing({
  placed,
  values,
  box,
  scale,
}: {
  placed: Placed[];
  values: Record<string, FormValue>;
  box: PageBox;
  scale: number;
}) {
  const fontReady = useFontReady();
  const size = displaySize(box);
  const drawings = useMemo(
    () =>
      fontReady
        ? placed.flatMap(({ key, field, widget }) => {
            const value = values[field.name];
            return value?.kind === "signature"
              ? [{ key, payloads: widgetDrawing(field, widget, value, canvasMeasure) }]
              : [];
          })
        : [],
    [placed, values, fontReady],
  );
  if (!drawings.length) return null;
  return (
    <svg
      className="pointer-events-none absolute inset-0 overflow-visible"
      width={size.width * scale}
      height={size.height * scale}
      viewBox={`0 0 ${String(size.width)} ${String(size.height)}`}
      aria-hidden
    >
      {drawings.map(({ key, payloads }) => (
        <g key={key}>
          <g transform={`matrix(${userToDisplayMatrix(box).join(" ")})`}>
            {payloads.map((p, i) => (p.kind === "text" ? null : <UserSpaceShape key={i} payload={p} />))}
          </g>
          {payloads.map((p, i) => (p.kind === "text" ? <DisplayText key={i} payload={p} box={box} /> : null))}
        </g>
      ))}
    </svg>
  );
}

const ALIGN = ["left", "center", "right"] as const;
/** Close CSS stand-ins for the field's own font while typing (pdf.js draws the real one). */
const FONT_STACK: Record<FontFamily, string> = {
  sans: "Helvetica, Arial, sans-serif",
  serif: '"Times New Roman", Times, serif',
  mono: '"Courier New", Courier, monospace',
};
/** Approximate advance of one character, as a fraction of the font size (for comb boxes). */
const CHAR_WIDTH = 0.6;
/** Fillable fields get a light tint on hover so they're discoverable. */
const HINT = "rounded-[2px] outline-none hover:bg-sky-500/15 focus-visible:ring-2 focus-visible:ring-sky-500";

interface ControlProps {
  docId: string;
  field: FormField;
  widget: FieldWidget;
  value: FormValue;
  scale: number;
  style: CSSProperties;
}

/** Text and choice controls are see-through until focused: the page (or our drawing) shows the value. */
function TextControl({ docId, field, widget, value, scale, style }: ControlProps) {
  const [focused, setFocused] = useState(false);
  // Typing during one focus undoes as one step.
  const [session, setSession] = useState<string | null>(null);
  const text = value.kind === "text" ? value.value : "";
  const { fontSize } = textLayout(field, widget, text, canvasMeasure);
  // Comb fields: one character per box, so spread characters over equal cells.
  const cell = field.comb && field.maxLength ? widgetDisplayRect(widget).width / field.maxLength : 0;
  const spacing = cell ? Math.max(0, cell - fontSize * CHAR_WIDTH) : 0;
  const props = {
    value: text,
    "aria-label": field.name,
    spellCheck: false,
    readOnly: field.readOnly,
    tabIndex: field.readOnly ? -1 : undefined,
    maxLength: field.maxLength ?? undefined,
    onFocus: () => {
      setFocused(true);
      setSession(crypto.randomUUID());
    },
    onBlur: () => setFocused(false),
    title: field.scripts.unsupported ? t("forms.unsupportedScripts") : undefined,
    className: cn(
      "absolute resize-none border-0 p-0",
      HINT,
      focused ? "bg-white ring-2 ring-sky-500" : "bg-transparent text-transparent caret-transparent",
    ),
    style: {
      ...style,
      color: focused ? (field.color ?? "black") : undefined,
      fontFamily: FONT_STACK[field.font],
      fontSize: fontSize * scale,
      lineHeight: LINE_HEIGHT,
      paddingInline: cell ? (spacing / 2) * scale : TEXT_PADDING * scale,
      letterSpacing: cell ? spacing * scale : undefined,
      textAlign: cell ? "left" : ALIGN[widget.align],
    },
  };
  const onChange = (next: string) => {
    // Built-in keystroke rules (e.g. numbers only) reject invalid input, like Acrobat.
    if (!acceptsKeystroke(field.scripts.keystroke, next)) return;
    setFieldValue(docId, field.name, { kind: "text", value: next }, session ?? undefined);
  };
  return field.multiline ? (
    <textarea
      {...props}
      style={{ ...props.style, paddingBlock: TEXT_PADDING * scale }}
      onChange={(e) => onChange(e.target.value)}
    />
  ) : (
    <input {...props} type="text" onChange={(e) => onChange(e.target.value)} />
  );
}

function ChoiceControl({ docId, field, value, scale, style }: ControlProps) {
  const [focused, setFocused] = useState(false);
  const selected = value.kind === "choice" ? value.selected : [];
  const multiple = field.multiSelect && !field.combo;
  return (
    <select
      aria-label={field.name}
      disabled={field.readOnly}
      multiple={multiple}
      value={multiple ? selected : (selected[0] ?? "")}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        const values = [...e.target.selectedOptions].map((o) => o.value);
        setFieldValue(docId, field.name, {
          kind: "choice",
          selected: values,
          indices: optionIndices(field.options, values),
        });
      }}
      className={cn(
        "absolute appearance-none border-0 p-0",
        HINT,
        focused ? "bg-white text-black ring-2 ring-sky-500" : "bg-transparent text-transparent",
      )}
      style={{
        ...style,
        color: focused ? (field.color ?? "black") : undefined,
        fontFamily: FONT_STACK[field.font],
        fontSize: 10 * scale,
      }}
    >
      {!multiple && selected.length === 0 && <option value="" disabled hidden />}
      {field.options.map((o) => (
        <option key={o.value} value={o.value} className="text-black">
          {o.label}
        </option>
      ))}
    </select>
  );
}

function FieldControl(props: ControlProps) {
  const { docId, field, widget, value, style } = props;
  switch (field.kind) {
    case "text":
      return <TextControl {...props} />;
    case "choice":
      return <ChoiceControl {...props} />;
    case "checkbox": {
      const checked = value.kind === "checkbox" && value.checked;
      return (
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          disabled={field.readOnly}
          aria-label={field.name}
          className={cn("absolute cursor-pointer", HINT)}
          style={style}
          onClick={() => setFieldValue(docId, field.name, { kind: "checkbox", checked: !checked })}
        />
      );
    }
    case "radio": {
      const on = value.kind === "radio" && value.selected !== null && value.selected === widget.exportValue;
      return (
        <button
          type="button"
          role="radio"
          aria-checked={on}
          disabled={field.readOnly}
          aria-label={`${field.name}: ${widget.exportValue ?? ""}`}
          className={cn("absolute cursor-pointer rounded-full", HINT)}
          style={style}
          onClick={() => {
            if (!on && widget.exportValue !== null)
              setFieldValue(docId, field.name, { kind: "radio", selected: widget.exportValue });
          }}
        />
      );
    }
    case "signature":
      return <SignatureControl {...props} />;
  }
}

function SignatureControl({ docId, field, widget, value, style }: ControlProps) {
  const [open, setOpen] = useState(false);
  const strokes = value.kind === "signature" ? value.strokes : [];
  const d = widgetDisplayRect(widget);
  return (
    <>
      <button
        type="button"
        aria-label={
          strokes.length
            ? t("forms.changeSignatureFor", { name: field.name })
            : t("forms.signFor", { name: field.name })
        }
        title={strokes.length ? t("forms.changeSignature") : t("forms.signHere")}
        disabled={field.readOnly}
        className={cn("absolute cursor-pointer", HINT, !strokes.length && "bg-sky-500/10")}
        style={style}
        onClick={() => setOpen(true)}
      />
      {open && (
        <SignaturePad
          open
          onOpenChange={setOpen}
          aspect={d.width / Math.max(1, d.height)}
          initial={strokes}
          onApply={(next) => setFieldValue(docId, field.name, { kind: "signature", strokes: next })}
        />
      )}
    </>
  );
}

/** A "Reset form" push button: resets its fields to the PDF's values in one undo step. */
function ResetControl({ docId, reset, style }: { docId: string; reset: ResetButton; style: CSSProperties }) {
  return (
    <button
      type="button"
      aria-label={t("forms.resetForm")}
      title={t("forms.resetForm")}
      className={cn("absolute cursor-pointer", HINT)}
      style={style}
      onClick={() => {
        const doc = useFormStore.getState().docs[docId];
        if (!doc) return;
        changeFields(
          docId,
          resetTargets(doc.fields, reset).map((f) => ({ fieldName: f.name, value: f.initial })),
        );
      }}
    />
  );
}

interface FormLayerProps {
  docId: string;
  pageIndex: number;
  info: PageInfo;
  zoom: number;
  /**
   * "drawing" goes under the annotations (filled values, as exported); "controls" goes
   * above them so fields can be clicked.
   */
  part: "drawing" | "controls";
}

/** Fillable form fields of one page. Renders nothing for pages without fields. */
export const FormLayer = memo(function FormLayer({ docId, pageIndex, info, zoom, part }: FormLayerProps) {
  const doc = useFormStore((s) => s.docs[docId]);
  const selectTool = useToolStore((s) => s.tool === "select");
  const fields = doc?.fields;
  const box = useMemo<PageBox>(() => ({ view: info.view, rotation: info.rotation }), [info]);
  const placed = useMemo<Placed[]>(
    () =>
      (fields ?? []).flatMap((field) =>
        field.widgets.flatMap((widget, i) =>
          widget.pageIndex === pageIndex ? [{ key: `${field.name}#${String(i)}`, field, widget }] : [],
        ),
      ),
    [fields, pageIndex],
  );
  const resets = useMemo(
    () => (doc?.resets ?? []).filter((r) => r.pageIndex === pageIndex),
    [doc?.resets, pageIndex],
  );
  if (!doc || (!placed.length && !resets.length)) return null;
  const scale = CSS_PER_PT * zoom;
  const pointerEvents = selectTool ? "auto" : "none";

  if (part === "drawing") return <FormDrawing placed={placed} values={doc.values} box={box} scale={scale} />;

  return (
    <div
      className="pointer-events-none absolute inset-0"
      role="group"
      aria-label={t("forms.layer", { number: pageIndex + 1 })}
    >
      {placed.map(({ key, field, widget }) => {
        const d = widgetDisplayRect(widget);
        const style: CSSProperties = {
          left: d.x * scale,
          top: d.y * scale,
          width: d.width * scale,
          height: d.height * scale,
          // Fields are fillable with the select tool; drawing tools draw over them.
          pointerEvents: field.readOnly ? "none" : pointerEvents,
        };
        return (
          <FieldControl
            key={key}
            docId={docId}
            field={field}
            widget={widget}
            value={fieldValue(doc, field)}
            scale={scale}
            style={style}
          />
        );
      })}
      {resets.map((reset) => {
        const d = widgetDisplayRect(reset);
        return (
          <ResetControl
            key={reset.annotationId}
            docId={docId}
            reset={reset}
            style={{
              left: d.x * scale,
              top: d.y * scale,
              width: d.width * scale,
              height: d.height * scale,
              pointerEvents,
            }}
          />
        );
      })}
    </div>
  );
});
