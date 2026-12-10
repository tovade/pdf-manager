import { memo, useEffect, useMemo, useState, type CSSProperties } from "react";

import type { FormValue } from "@/lib/api";
import { displaySize, userToDisplayMatrix, type PageBox } from "@/features/annotations/geometry";
import { DisplayText, UserSpaceShape } from "@/features/annotations/render";
import { useToolStore } from "@/features/annotations/store";
import {
  canvasMeasure,
  ensureTextFont,
  isTextFontReady,
  LINE_HEIGHT,
  TEXT_PADDING,
} from "@/features/annotations/text-layout";
import { CSS_PER_PT } from "@/features/viewer/layout";
import type { PageInfo } from "@/features/viewer/pdf";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { acceptsKeystroke } from "./acrobat";
import { changeFields, setFieldValue } from "./autosave";
import { fieldFontSize, widgetDisplayRect, widgetDrawing } from "./drawing";
import {
  optionIndices,
  resetTargets,
  type FieldWidget,
  type FontFamily,
  type FormField,
  type ResetButton,
} from "./fields";
import { SignaturePad } from "./signature-pad";
import { useFormStore } from "./store";

interface Placed {
  key: string;
  field: FormField;
  widget: FieldWidget;
}

/** True once the annotation font is loaded (measuring needs it). */
function useFontReady(): boolean {
  const [ready, setReady] = useState(isTextFontReady);
  useEffect(() => {
    if (ready) return;
    let alive = true;
    void ensureTextFont().then(() => {
      if (alive) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [ready]);
  return ready;
}

/**
 * Drawn signatures (pdf.js draws every other kind of value itself, in the PDF's own look,
 * see storage.ts). Drawn exactly as the export draws them.
 */
function SignatureDrawing({
  docId,
  placed,
  box,
  scale,
}: {
  docId: string;
  placed: Placed[];
  box: PageBox;
  scale: number;
}) {
  const values = useFormStore((s) => s.docs[docId]?.values);
  const fontReady = useFontReady();
  const size = displaySize(box);
  const matrix = useMemo(() => `matrix(${userToDisplayMatrix(box).join(" ")})`, [box]);
  const drawings = useMemo(
    () =>
      fontReady && values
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
          <g transform={matrix}>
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
const HINT = "rounded-[2px] outline-none hover:bg-hint/15 focus-visible:ring-2 focus-visible:ring-hint";

interface ControlProps {
  docId: string;
  field: FormField;
  widget: FieldWidget;
  value: FormValue;
  scale: number;
  interactive: boolean;
}

function widgetBoxStyle(
  w: Pick<FieldWidget, "rect" | "box">,
  scale: number,
  interactive: boolean,
): CSSProperties {
  const d = widgetDisplayRect(w);
  return {
    left: d.x * scale,
    top: d.y * scale,
    width: d.width * scale,
    height: d.height * scale,
    pointerEvents: interactive ? "auto" : "none",
  };
}

/** Text and choice controls are see-through until focused: the page (or our drawing) shows the value. */
function TextControl({ docId, field, widget, value, scale, interactive }: ControlProps) {
  const [focused, setFocused] = useState(false);
  // Typing during one focus undoes as one step.
  const [session, setSession] = useState<string | null>(null);
  const text = value.kind === "text" ? value.value : "";
  const fontSize = fieldFontSize(field, widget, text, canvasMeasure);
  // Comb fields: one character per box, so spread characters over equal cells.
  const cell = field.comb && field.maxLength ? widgetDisplayRect(widget).width / field.maxLength : 0;
  const spacing = cell ? Math.max(0, cell - fontSize * CHAR_WIDTH) : 0;
  const baseStyle = widgetBoxStyle(widget, scale, interactive && !field.readOnly);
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
      focused ? "bg-white ring-2 ring-hint" : "bg-transparent text-transparent caret-transparent",
    ),
    style: {
      ...baseStyle,
      color: focused ? (field.color ?? "black") : undefined,
      fontFamily: FONT_STACK[field.font],
      fontSize: fontSize * scale,
      lineHeight: LINE_HEIGHT,
      paddingInline: cell ? (spacing / 2) * scale : TEXT_PADDING * scale,
      letterSpacing: cell ? spacing * scale : undefined,
      textAlign: cell ? "left" : ALIGN[widget.align],
    } satisfies CSSProperties,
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

function ChoiceControl({ docId, field, widget, value, scale, interactive }: ControlProps) {
  const [focused, setFocused] = useState(false);
  const selected = value.kind === "choice" ? value.selected : [];
  const multiple = field.multiSelect && !field.combo;
  const baseStyle = widgetBoxStyle(widget, scale, interactive && !field.readOnly);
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
        focused ? "bg-white text-black ring-2 ring-hint" : "bg-transparent text-transparent",
      )}
      style={{
        ...baseStyle,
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

const FieldControl = memo(function FieldControl(props: ControlProps) {
  const { docId, field, widget, value, scale, interactive } = props;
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
          style={widgetBoxStyle(widget, scale, interactive && !field.readOnly)}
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
          style={widgetBoxStyle(widget, scale, interactive && !field.readOnly)}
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
});

function SignatureControl({ docId, field, widget, value, scale, interactive }: ControlProps) {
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
        className={cn("absolute cursor-pointer", HINT, !strokes.length && "bg-hint/10")}
        style={widgetBoxStyle(widget, scale, interactive && !field.readOnly)}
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
const ResetControl = memo(function ResetControl({
  docId,
  reset,
  scale,
  interactive,
}: {
  docId: string;
  reset: ResetButton;
  scale: number;
  interactive: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={t("forms.resetForm")}
      title={t("forms.resetForm")}
      className={cn("absolute cursor-pointer", HINT)}
      style={widgetBoxStyle(reset, scale, interactive)}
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
});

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

function FormDrawingLayer({ docId, pageIndex, info, zoom }: Omit<FormLayerProps, "part">) {
  const fields = useFormStore((s) => s.docs[docId]?.fields);
  const box = useMemo<PageBox>(() => ({ view: info.view, rotation: info.rotation }), [info]);
  const signaturePlaced = useMemo<Placed[]>(
    () =>
      (fields ?? []).flatMap((field) =>
        field.kind === "signature"
          ? field.widgets.flatMap((widget, i) =>
              widget.pageIndex === pageIndex ? [{ key: `${field.name}#${String(i)}`, field, widget }] : [],
            )
          : [],
      ),
    [fields, pageIndex],
  );
  if (!signaturePlaced.length) return null;
  return <SignatureDrawing docId={docId} placed={signaturePlaced} box={box} scale={CSS_PER_PT * zoom} />;
}

function FormControlsLayer({ docId, pageIndex, zoom }: Omit<FormLayerProps, "part" | "info">) {
  const fields = useFormStore((s) => s.docs[docId]?.fields);
  const allResets = useFormStore((s) => s.docs[docId]?.resets);
  const values = useFormStore((s) => s.docs[docId]?.values);
  const selectTool = useToolStore((s) => s.tool === "select");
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
    () => (allResets ?? []).filter((r) => r.pageIndex === pageIndex),
    [allResets, pageIndex],
  );
  if (!values || (!placed.length && !resets.length)) return null;
  const scale = CSS_PER_PT * zoom;

  return (
    <div
      className="pointer-events-none absolute inset-0"
      role="group"
      aria-label={t("forms.layer", { number: pageIndex + 1 })}
    >
      {placed.map(({ key, field, widget }) => (
        <FieldControl
          key={key}
          docId={docId}
          field={field}
          widget={widget}
          value={values[field.name] ?? field.initial}
          scale={scale}
          interactive={selectTool}
        />
      ))}
      {resets.map((reset) => (
        <ResetControl
          key={reset.annotationId}
          docId={docId}
          reset={reset}
          scale={scale}
          interactive={selectTool}
        />
      ))}
    </div>
  );
}

/** Fillable form fields of one page. Renders nothing for pages without fields. */
export const FormLayer = memo(function FormLayer({ docId, pageIndex, info, zoom, part }: FormLayerProps) {
  if (part === "drawing")
    return <FormDrawingLayer docId={docId} pageIndex={pageIndex} info={info} zoom={zoom} />;
  return <FormControlsLayer docId={docId} pageIndex={pageIndex} zoom={zoom} />;
});
