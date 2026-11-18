import { describe, expect, it } from "vitest";

import type { AnnotationPayload } from "@/lib/api";
import { userToDisplay, type PageBox } from "@/features/annotations/geometry";
import { TEXT_PADDING } from "@/features/annotations/text-layout";

import { fieldFontSize, textLayout, toSaved, widgetDrawing, type MeasureFor } from "./drawing";
import { groupFields, parseWidget, sameValue, type FormField } from "./fields";

const letter: PageBox = { view: [0, 0, 612, 792], rotation: 0 };
const rotated: PageBox = { view: [0, 0, 612, 792], rotation: 90 };
/** Every character is half the font size wide. */
const measureFor: MeasureFor = (size) => (s) => s.length * size * 0.5;

const widget = (extra: Record<string, unknown>) => ({
  subtype: "Widget",
  fieldName: "name",
  fieldType: "Tx",
  rect: [100, 600, 300, 620],
  fieldValue: "",
  defaultAppearanceData: { fontSize: 0 },
  ...extra,
});

function field(raw: Record<string, unknown>, box = letter): FormField {
  const parsed = parseWidget(widget(raw), 0, box);
  if (!parsed) throw new Error("not a widget");
  const [f] = groupFields([parsed]);
  if (!f) throw new Error("no field");
  return f;
}

const kinds = (payloads: AnnotationPayload[]) => payloads.map((p) => p.kind);

describe("parsing pdf.js widgets", () => {
  it("reads text, checkbox, radio and choice fields with their PDF values", () => {
    expect(field({ fieldValue: "Ada", multiLine: true, maxLen: 20 })).toMatchObject({
      kind: "text",
      initial: { kind: "text", value: "Ada" },
      multiline: true,
      maxLength: 20,
    });
    expect(
      field({ fieldType: "Btn", checkBox: true, exportValue: "Yes", fieldValue: "Yes" }).initial,
    ).toEqual({
      kind: "checkbox",
      checked: true,
    });
    expect(
      field({ fieldType: "Btn", checkBox: true, exportValue: "Yes", fieldValue: "Off" }).initial,
    ).toEqual({
      kind: "checkbox",
      checked: false,
    });
    expect(field({ fieldType: "Btn", radioButton: true, buttonValue: "B", fieldValue: "B" }).initial).toEqual(
      {
        kind: "radio",
        selected: "B",
      },
    );
    const choice = field({
      fieldType: "Ch",
      combo: true,
      fieldValue: "fr",
      options: [
        { exportValue: "fr", displayValue: "France" },
        { exportValue: "de", displayValue: "Germany" },
      ],
    });
    expect(choice.initial).toEqual({ kind: "choice", selected: ["fr"], indices: [0] });
    expect(choice.options).toEqual([
      { value: "fr", label: "France" },
      { value: "de", label: "Germany" },
    ]);
  });

  it("reads signature fields and the field's font, color, comb and scripts", () => {
    expect(field({ fieldType: "Sig" }).initial).toEqual({ kind: "signature", strokes: [] });
    const f = field({
      id: "12R",
      comb: true,
      maxLen: 6,
      defaultAppearanceData: { fontSize: 9, fontName: "Cour", fontColor: new Uint8ClampedArray([0, 0, 255]) },
      actions: new Map([["Format", ['AFNumber_Format(2, 0, 0, 0, "$", true);']]]),
    });
    expect(f.widgets[0]?.annotationId).toBe("12R");
    expect([f.comb, f.font, f.color]).toEqual([true, "mono", "rgb(0, 0, 255)"]);
    expect(f.actions).toEqual({ Format: ['AFNumber_Format(2, 0, 0, 0, "$", true);'] });
    expect(field({ defaultAppearanceData: { fontName: "TiRo" } }).font).toBe("serif");
    expect(field({ comb: true }).comb).toBe(false); // a comb needs a maximum length
  });

  it("skips push buttons, hidden and malformed widgets", () => {
    expect(parseWidget(widget({ fieldType: "Btn", pushButton: true }), 0, letter)).toBeNull();
    expect(parseWidget(widget({ hidden: true }), 0, letter)).toBeNull();
    expect(parseWidget(widget({ rect: [1, 2, 3] }), 0, letter)).toBeNull();
    expect(parseWidget({ subtype: "Link" }, 0, letter)).toBeNull();
    expect(parseWidget(null, 0, letter)).toBeNull();
  });

  it("groups radio buttons (and repeated fields) by name, normalizing rects", () => {
    const a = parseWidget(
      widget({
        fieldName: "size",
        fieldType: "Btn",
        radioButton: true,
        buttonValue: "S",
        rect: [20, 10, 10, 20],
      }),
      0,
      letter,
    );
    const b = parseWidget(
      widget({ fieldName: "size", fieldType: "Btn", radioButton: true, buttonValue: "L", fieldValue: "L" }),
      2,
      letter,
    );
    const fields = groupFields([a, b].flatMap((x) => (x ? [x] : [])));
    expect(fields).toHaveLength(1);
    expect(fields[0]?.widgets.map((w) => [w.pageIndex, w.exportValue, w.rect])).toEqual([
      [0, "S", [10, 10, 20, 20]],
      [2, "L", [100, 600, 300, 620]],
    ]);
    expect(fields[0]?.initial).toEqual({ kind: "radio", selected: null });
    expect(sameValue({ kind: "radio", selected: null }, { kind: "radio", selected: null })).toBe(true);
  });
});

describe("drawing filled fields", () => {
  it("auto-sizes single-line text to the height, then shrinks it to fit the width", () => {
    const f = field({});
    const w = f.widgets[0];
    if (!w) throw new Error();
    expect(fieldFontSize(f, w, "short", measureFor)).toBe(12);
    // 40 chars at 12pt = 240pt > 192pt of room: scaled down to fit.
    const long = "x".repeat(40);
    const size = fieldFontSize(f, w, long, measureFor);
    expect(measureFor(size)(long)).toBeLessThanOrEqual(200 - TEXT_PADDING * 2 + 0.01);
    const fixed = field({ defaultAppearanceData: { fontSize: 9 } });
    const fw = fixed.widgets[0];
    if (!fw) throw new Error();
    expect(fieldFontSize(fixed, fw, long, measureFor)).toBe(9);
  });

  it("centers single-line text vertically and honors alignment", () => {
    const f = field({ textAlignment: 2, defaultAppearanceData: { fontSize: 10 } });
    const w = f.widgets[0];
    if (!w) throw new Error();
    const t = textLayout(f, w, "abcd", measureFor);
    // Widget display rect: x 100..300, y 172..192.
    expect(t.top + t.height / 2).toBeCloseTo(182);
    expect(t.left).toBeCloseTo(100 + (200 - 2 * TEXT_PADDING - 20));
    expect(t.lines).toEqual(["abcd"]);
  });

  it("wraps multi-line text from the top", () => {
    const f = field({ multiLine: true, rect: [0, 0, 58, 100], defaultAppearanceData: { fontSize: 10 } });
    const w = f.widgets[0];
    if (!w) throw new Error();
    const t = textLayout(f, w, "aaaa bbbb cccc", measureFor);
    expect(t.lines).toEqual(["aaaa bbbb", "cccc"]);
    expect(t.top).toBe(692);
  });

  it("draws a background plus the value for each kind", () => {
    const text = field({ fieldValue: "x" });
    const box = field({ fieldType: "Btn", checkBox: true, exportValue: "Yes" });
    const radio = field({ fieldType: "Btn", radioButton: true, buttonValue: "A" });
    const [tw] = text.widgets;
    const [bw] = box.widgets;
    const [rw] = radio.widgets;
    if (!tw || !bw || !rw) throw new Error();
    expect(kinds(widgetDrawing(text, tw, { kind: "text", value: "Hi" }, measureFor))).toEqual([
      "rect",
      "text",
    ]);
    expect(kinds(widgetDrawing(text, tw, { kind: "text", value: "" }, measureFor))).toEqual(["rect"]);
    expect(kinds(widgetDrawing(box, bw, { kind: "checkbox", checked: true }, measureFor))).toEqual([
      "rect",
      "line",
      "line",
    ]);
    expect(kinds(widgetDrawing(radio, rw, { kind: "radio", selected: "A" }, measureFor))).toEqual([
      "ellipse",
      "ellipse",
    ]);
    expect(kinds(widgetDrawing(radio, rw, { kind: "radio", selected: "B" }, measureFor))).toEqual([
      "ellipse",
    ]);
  });

  it("places text upright on a rotated page", () => {
    const f = field({ defaultAppearanceData: { fontSize: 10 } }, rotated);
    const w = f.widgets[0];
    if (!w) throw new Error();
    const [, text] = widgetDrawing(f, w, { kind: "text", value: "Hi" }, measureFor);
    if (text?.kind !== "text") throw new Error("expected text");
    expect(text.rotation).toBe(90);
    // Its stored corner maps back to the layout's display top-left.
    const t = textLayout(f, w, "Hi", measureFor);
    const [dx, dy] = userToDisplay(rotated, [text.x, text.y]);
    expect(dx).toBeCloseTo(t.left);
    expect(dy).toBeCloseTo(t.top);
  });

  it("saves the value with a drawing for every widget", () => {
    const f = field({});
    const saved = toSaved(f, { kind: "text", value: "Ada" }, measureFor);
    expect(saved.fieldName).toBe("name");
    expect(saved.widgets).toHaveLength(1);
    expect(saved.widgets[0]?.rect).toEqual([100, 600, 300, 620]);
    expect(kinds(saved.widgets[0]?.drawing ?? [])).toEqual(["rect", "text"]);
  });
});
