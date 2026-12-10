import { beforeEach, describe, expect, it } from "vitest";

import { groupFields, parseWidget, sameValue } from "./fields";
import { fieldValue, useFormStore } from "./store";

const box = { view: [0, 0, 612, 792] as const, rotation: 0 };
const widget = (r: Record<string, unknown>) => ({ subtype: "Widget", rect: [0, 0, 100, 20], ...r });

function fields() {
  const raw = [
    widget({ id: "1R", fieldName: "name", fieldType: "Tx", fieldValue: "Original" }),
    widget({ id: "2R", fieldName: "agree", fieldType: "Btn", checkBox: true, exportValue: "Yes" }),
    widget({
      id: "3R",
      fieldName: "price",
      fieldType: "Tx",
      actions: { Format: ['AFNumber_Format(2, 0, 0, 0, "$", true);'] },
    }),
    widget({ id: "4R", fieldName: "qty", fieldType: "Tx" }),
    widget({
      id: "5R",
      fieldName: "total",
      fieldType: "Tx",
      readOnly: true,
      actions: { Calculate: ['AFSimple_Calculate("SUM", new Array ("price", "qty"));'] },
    }),
  ];
  return groupFields(raw.flatMap((r) => parseWidget(r, 0, box) ?? []));
}

const doc = () => {
  const d = useFormStore.getState().docs.d;
  if (!d) throw new Error("not loaded");
  return d;
};
const store = () => useFormStore.getState();
const text = (value: string) => ({ kind: "text" as const, value });

describe("form store", () => {
  beforeEach(() => {
    useFormStore.setState({ docs: {} });
    store().load("d", fields(), []);
  });

  it("loads saved values for fields that exist, once", () => {
    useFormStore.setState({ docs: {} });
    store().load("d", fields(), [
      { fieldName: "name", value: text("Saved"), widgets: [] },
      { fieldName: "gone", value: text("x"), widgets: [] },
    ]);
    expect(doc().values).toEqual({ name: text("Saved") });
    store().load("d", fields(), []);
    expect(doc().values).toEqual({ name: text("Saved") });
  });

  it("forgets a value set back to the PDF's own", () => {
    const name = doc().fields.find((f) => f.name === "name");
    if (!name) throw new Error();
    expect(fieldValue(doc(), name)).toEqual(text("Original"));
    store().change("d", [{ fieldName: "name", value: text("Ada") }]);
    expect(doc().values.name).toEqual(text("Ada"));
    expect([doc().revision, doc().status]).toEqual([1, "pending"]);
    store().change("d", [{ fieldName: "name", value: text("Original") }]);
    expect(doc().values.name).toBeUndefined();
  });

  it("undoes and redoes; typing in one session is one step", () => {
    store().change("d", [{ fieldName: "name", value: text("A") }], "s1");
    store().change("d", [{ fieldName: "name", value: text("Ad") }], "s1");
    store().change("d", [{ fieldName: "name", value: text("Ada") }], "s1");
    store().change("d", [{ fieldName: "agree", value: { kind: "checkbox", checked: true } }]);
    expect(doc().undo).toHaveLength(2);

    store().undo("d");
    expect(doc().values.agree).toBeUndefined();
    store().undo("d");
    expect(doc().values.name).toBeUndefined(); // back to the PDF's value in one step
    store().redo("d");
    expect(doc().values.name).toEqual(text("Ada"));

    // A new edit drops the redo stack.
    store().change("d", [{ fieldName: "qty", value: text("2") }]);
    expect(doc().redo).toHaveLength(0);
    // A new session in the same field is a new step.
    store().change("d", [{ fieldName: "name", value: text("Bob") }], "s2");
    expect(doc().undo).toHaveLength(3);
  });

  it("formats display text and recomputes calculations in the same undo step", () => {
    store().change("d", [{ fieldName: "price", value: text("1234.5") }]);
    expect(doc().display.price).toBe("$1,234.50");
    expect(doc().values.total).toEqual(text("1234.5"));
    store().change("d", [{ fieldName: "qty", value: text("3") }]);
    expect(doc().values.total).toEqual(text("1237.5"));
    store().undo("d");
    expect(doc().values.total).toEqual(text("1234.5"));
    expect(doc().undo).toHaveLength(1);
  });

  it("ignores read-only fields and unknown fields", () => {
    store().change("d", [{ fieldName: "total", value: text("999") }]);
    store().change("d", [{ fieldName: "nope", value: text("x") }]);
    expect(doc().values).toEqual({});
    expect(doc().revision).toBe(0);
  });

  it("tracks what was saved", () => {
    store().change("d", [{ fieldName: "name", value: text("A") }]);
    store().change("d", [{ fieldName: "qty", value: text("1") }]);
    store().markSaved("d", 1);
    expect(doc().status).toBe("pending");
    store().markSaved("d", 2);
    expect([doc().savedRevision, doc().status]).toEqual([2, "saved"]);
  });

  it("bumps pageRevisions only for affected non-signature pages", () => {
    useFormStore.setState({ docs: {} });
    const parsed = [
      parseWidget(widget({ id: "1R", fieldName: "p0", fieldType: "Tx" }), 0, box),
      parseWidget(
        widget({
          id: "2R",
          fieldName: "sum",
          fieldType: "Tx",
          fieldValue: "0",
          readOnly: true,
          actions: { Calculate: ['AFSimple_Calculate("SUM", new Array ("p0"));'] },
        }),
        2,
        box,
      ),
      parseWidget(widget({ id: "3R", fieldName: "sig", fieldType: "Sig" }), 1, box),
    ].flatMap((w) => (w ? [w] : []));
    const multiPage = groupFields(parsed);
    store().load("d", multiPage, []);
    const initialRevs = doc().pageRevisions;
    expect(initialRevs).toEqual({});

    // Editing a signature never needs a pdf.js canvas re-render.
    store().change("d", [{ fieldName: "sig", value: { kind: "signature", strokes: [[[0, 0, 0.5]]] } }]);
    expect(doc().pageRevisions).toBe(initialRevs);

    // Editing p0 bumps page 0 AND page 2 (cross-page calculated field), leaving page 1 untouched.
    store().change("d", [{ fieldName: "p0", value: text("5") }]);
    expect(doc().pageRevisions[0]).toBe(1);
    expect(doc().pageRevisions[1]).toBeUndefined();
    expect(doc().pageRevisions[2]).toBe(1);
  });

  it("compares FormValue structurally without JSON serialization", () => {
    expect(sameValue(text("a"), text("a"))).toBe(true);
    expect(sameValue(text("a"), text("b"))).toBe(false);
    expect(
      sameValue(
        { kind: "choice", selected: ["a"], indices: [0] },
        { kind: "choice", selected: ["a"], indices: [0] },
      ),
    ).toBe(true);
    expect(
      sameValue(
        { kind: "choice", selected: ["a"], indices: [0] },
        { kind: "choice", selected: ["a"], indices: [1] },
      ),
    ).toBe(false);
    expect(
      sameValue(
        { kind: "signature", strokes: [[[0.1, 0.2, 0.5]]] },
        { kind: "signature", strokes: [[[0.1, 0.2, 0.5]]] },
      ),
    ).toBe(true);
    expect(
      sameValue(
        { kind: "signature", strokes: [[[0.1, 0.2, 0.5]]] },
        { kind: "signature", strokes: [[[0.1, 0.3, 0.5]]] },
      ),
    ).toBe(false);
  });
});
