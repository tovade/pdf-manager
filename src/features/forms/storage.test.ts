import { describe, expect, it } from "vitest";

import { groupFields, parseWidget } from "./fields";
import { storageEntries } from "./storage";

const box = { view: [0, 0, 612, 792] as const, rotation: 0 };
const fields = groupFields(
  [
    { id: "1R", fieldName: "name", fieldType: "Tx" },
    { id: "2R", fieldName: "agree", fieldType: "Btn", checkBox: true, exportValue: "Yes" },
    { id: "3R", fieldName: "size", fieldType: "Btn", radioButton: true, buttonValue: "S" },
    { id: "4R", fieldName: "size", fieldType: "Btn", radioButton: true, buttonValue: "L" },
    { id: "5R", fieldName: "country", fieldType: "Ch", combo: true },
    { id: "6R", fieldName: "langs", fieldType: "Ch", multiSelect: true },
    { id: "7R", fieldName: "sig", fieldType: "Sig" },
  ].flatMap((r) => parseWidget({ subtype: "Widget", rect: [0, 0, 10, 10], ...r }, 0, box) ?? []),
);

describe("pdf.js storage entries", () => {
  it("has no entries for fields the user didn't change", () => {
    expect(storageEntries(fields, {}).size).toBe(0);
  });

  it("maps each kind of value to what pdf.js expects, per widget", () => {
    const entries = storageEntries(
      fields,
      {
        name: { kind: "text", value: "1234.5" },
        agree: { kind: "checkbox", checked: true },
        size: { kind: "radio", selected: "L" },
        country: { kind: "choice", selected: ["de"], indices: [1] },
        langs: { kind: "choice", selected: ["en", "fr"], indices: [0, 2] },
        sig: { kind: "signature", strokes: [[[0, 0, 0.5]]] },
      },
      { name: "$1,234.50" },
    );
    expect(Object.fromEntries(entries)).toEqual({
      "1R": { value: "1234.5", formattedValue: "$1,234.50" },
      "2R": { value: true },
      "3R": { value: false },
      "4R": { value: true },
      "5R": { value: "de" },
      "6R": { value: ["en", "fr"] },
    });
  });
});
