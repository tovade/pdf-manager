import { describe, expect, it } from "vitest";

import type { Annotation, AnnotationPayload } from "@/lib/api";

import type { PageBox } from "./geometry";
import { annotationFraction, groupByPage } from "./list";

const box: PageBox = { view: [0, 0, 600, 800], rotation: 0 };
const note = (x: number, y: number): AnnotationPayload => ({ kind: "note", x, y, text: "", color: "#000" });
const line: AnnotationPayload = { kind: "line", x1: 0, y1: 700, x2: 100, y2: 700, color: "#000", width: 2 };

let n = 0;
const ann = (pageIndex: number, payload: AnnotationPayload): Annotation => ({
  id: `a${String(++n)}`,
  documentId: "doc",
  pageIndex,
  zIndex: n,
  payload,
});

describe("groupByPage", () => {
  const low = ann(0, note(300, 100));
  const high = ann(0, note(300, 700));
  const left = ann(0, note(100, 700));
  const later = ann(2, line);
  const items = [later, low, high, left];

  it("groups by page in reading order (top to bottom, then left to right)", () => {
    const groups = groupByPage(items, () => box, null);
    expect(groups.map((g) => g.pageIndex)).toEqual([0, 2]);
    expect(groups[0]?.items.map((a) => a.id)).toEqual([left.id, high.id, low.id]);
  });

  it("filters by kind and drops empty pages", () => {
    const groups = groupByPage(items, () => box, "line");
    expect(groups).toEqual([{ pageIndex: 2, items: [later] }]);
  });
});

describe("annotationFraction", () => {
  it("is the annotation's top as a fraction of the displayed page height", () => {
    // Icon centred at user y = 400 → display top at 400 - 10.
    expect(annotationFraction(ann(0, note(300, 400)), box)).toBeCloseTo(390 / 800);
  });
});
