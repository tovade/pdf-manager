import { describe, expect, it } from "vitest";

import type { PageBox } from "@/features/annotations/geometry";

import { widgetDrawing, type MeasureFor } from "./drawing";
import { groupFields, parseResetButton, parseWidget, resetTargets } from "./fields";

const box: PageBox = { view: [0, 0, 612, 792], rotation: 0 };
const measureFor: MeasureFor = (size) => (s) => s.length * size * 0.5;
const widget = (r: Record<string, unknown>) => ({ subtype: "Widget", rect: [100, 100, 300, 140], ...r });
const fields = groupFields(
  [
    widget({ id: "1R", fieldName: "name.first", fieldType: "Tx" }),
    widget({ id: "2R", fieldName: "name.last", fieldType: "Tx" }),
    widget({ id: "3R", fieldName: "email", fieldType: "Tx" }),
    widget({ id: "4R", fieldName: "sig", fieldType: "Sig" }),
  ].flatMap((r) => parseWidget(r, 0, box) ?? []),
);
const names = (list: { name: string }[]) => list.map((f) => f.name);

describe("reset buttons", () => {
  const button = (resetForm: unknown) =>
    parseResetButton(widget({ id: "9R", fieldType: "Btn", pushButton: true, resetForm }), 0, box);

  it("reads push buttons with a reset action only", () => {
    expect(button({ fields: ["email"], refs: [], include: true })).toMatchObject({
      names: ["email"],
      include: true,
    });
    expect(parseResetButton(widget({ fieldType: "Btn", pushButton: true }), 0, box)).toBeNull();
    expect(parseResetButton(widget({ fieldType: "Btn", checkBox: true, resetForm: {} }), 0, box)).toBeNull();
  });

  it("targets listed fields (with their children), everything else, or all", () => {
    const listed = button({ fields: ["name"], refs: ["3R"], include: true });
    const except = button({ fields: ["name"], refs: [], include: false });
    const all = button({ fields: [], refs: [], include: true });
    if (!listed || !except || !all) throw new Error();
    expect(names(resetTargets(fields, listed))).toEqual(["name.first", "name.last", "email"]);
    expect(names(resetTargets(fields, except))).toEqual(["email", "sig"]);
    expect(names(resetTargets(fields, all))).toHaveLength(4);
  });
});

describe("drawn signatures", () => {
  it("draws strokes as pen outlines inside the field, without a background", () => {
    const sig = fields.find((f) => f.name === "sig");
    const w = sig?.widgets[0];
    if (!sig || !w) throw new Error();
    const drawing = widgetDrawing(
      sig,
      w,
      {
        kind: "signature",
        strokes: [
          [
            [0, 0, 0.5],
            [1, 1, 0.5],
          ],
          [],
        ],
      },
      measureFor,
    );
    expect(drawing.map((p) => p.kind)).toEqual(["pen"]);
    const pen = drawing[0];
    if (pen?.kind !== "pen") throw new Error();
    // Field display rect: x 100..300, y 652..692 (top-left origin) → user (100,140)…(300,100).
    expect(pen.points).toEqual([
      [100, 140, 0.5],
      [300, 100, 0.5],
    ]);
    expect(pen.outline?.length).toBeGreaterThan(3);
  });
});
