import { describe, expect, it } from "vitest";

import type { AnnotationPayload } from "@/lib/api";

import { displayToUser, userToDisplay, type PageBox } from "./geometry";
import {
  displayBounds,
  displayDeltaToUser,
  dragHandle,
  hitTest,
  MIN_FONT_SIZE,
  scaleTextFromCorner,
  textDisplayRect,
  translate,
  type PayloadOf,
} from "./shapes";

const box0: PageBox = { view: [0, 0, 600, 800], rotation: 0 };
const box90: PageBox = { view: [0, 0, 600, 800], rotation: 90 };

const line: AnnotationPayload = { kind: "line", x1: 0, y1: 0, x2: 100, y2: 0, color: "#000", width: 2 };
const rect: AnnotationPayload = {
  kind: "rect",
  x: 100,
  y: 100,
  width: 100,
  height: 50,
  stroke: "#000",
  fill: null,
  strokeWidth: 2,
};

describe("hitTest", () => {
  it("hits a note's icon around its centre on any rotation", () => {
    const note: AnnotationPayload = { kind: "note", x: 300, y: 400, text: "hi", color: "#facc15" };
    for (const box of [box0, box90]) {
      expect(hitTest(note, box, [309, 391], 0)).toBe(true);
      expect(hitTest(note, box, [312, 400], 0)).toBe(false);
      expect(displayBounds(note, box)).toMatchObject({ width: 20, height: 20 });
    }
    expect(translate(note, 5, -5)).toMatchObject({ x: 305, y: 395 });
  });

  it("hits lines within tolerance", () => {
    expect(hitTest(line, box0, [50, 3], 3)).toBe(true);
    expect(hitTest(line, box0, [50, 10], 3)).toBe(false);
    expect(hitTest(line, box0, [105, 0], 3)).toBe(false);
  });

  it("hits only the border of unfilled rects and the inside of filled ones", () => {
    expect(hitTest(rect, box0, [100, 125], 2)).toBe(true);
    expect(hitTest(rect, box0, [150, 125], 2)).toBe(false);
    expect(hitTest({ ...rect, fill: "#ff0000" }, box0, [150, 125], 2)).toBe(true);
  });

  it("hits text boxes in display orientation on rotated pages", () => {
    const text: AnnotationPayload = {
      kind: "text",
      x: 100,
      y: 700,
      width: 120,
      height: 30,
      text: "hi",
      fontSize: 12,
      color: "#000",
      lines: ["hi"],
      rotation: 90,
    };
    const [dx, dy] = userToDisplay(box90, [100, 700]);
    // Points inside / outside the box in display space, mapped back to user space.
    const inside = displayToUser(box90, [dx + 60, dy + 15]);
    expect(hitTest(text, box90, inside, 0)).toBe(true);
    const outside = displayToUser(box90, [dx + 130, dy + 15]);
    expect(hitTest(text, box90, outside, 0)).toBe(false);
  });
});

describe("translate and bounds", () => {
  it("moves every kind by the same offset", () => {
    const moved = translate(line, 10, -5);
    expect(moved).toMatchObject({ x1: 10, y1: -5, x2: 110, y2: -5 });
    expect(translate(rect, 1, 2)).toMatchObject({ x: 101, y: 102 });
  });

  it("converts display drags into user-space deltas for rotated pages", () => {
    // On a 90° page, dragging right on screen moves along +y in user space.
    const [ux, uy] = displayDeltaToUser(box90, [10, 0]);
    expect(ux).toBeCloseTo(0);
    expect(uy).toBeCloseTo(10);
  });

  it("pads bounds by the stroke width", () => {
    const b = displayBounds(rect, box0);
    expect(b.width).toBeCloseTo(102);
    expect(b.height).toBeCloseTo(52);
  });
});

describe("dragHandle", () => {
  const r = { x: 10, y: 10, width: 100, height: 50 };
  it("resizes from each side and keeps a minimum size", () => {
    expect(dragHandle(r, "se", 10, 5)).toEqual({ x: 10, y: 10, width: 110, height: 55 });
    expect(dragHandle(r, "nw", 10, 5)).toEqual({ x: 20, y: 15, width: 90, height: 45 });
    expect(dragHandle(r, "w", 500, 0).width).toBe(4);
    expect(dragHandle(r, "n", 0, 0)).toEqual(r);
  });
});

describe("scaleTextFromCorner", () => {
  const text: PayloadOf<"text"> = {
    kind: "text",
    x: 100,
    y: 700,
    width: 120,
    height: 30,
    text: "hi",
    fontSize: 12,
    color: "#000",
    lines: ["hi"],
    rotation: 0,
  };
  const start = textDisplayRect(box0, text);

  it("shrinks from the bottom-right corner, keeping the top-left fixed", () => {
    const next = scaleTextFromCorner(text, box0, start, "se", -start.width / 2, -start.height / 2);
    expect(next.fontSize).toBe(6);
    expect(next.width).toBeCloseTo(60);
    const r = textDisplayRect(box0, next);
    expect(r.x).toBeCloseTo(start.x);
    expect(r.y).toBeCloseTo(start.y);
  });

  it("shrinks from the top-left corner, keeping the right edge fixed", () => {
    const next = scaleTextFromCorner(text, box0, start, "nw", start.width / 2, start.height / 2);
    expect(next.fontSize).toBe(6);
    const r = textDisplayRect(box0, next);
    expect(r.x + next.width).toBeCloseTo(start.x + start.width);
  });

  it("clamps to the minimum font size", () => {
    const next = scaleTextFromCorner(text, box0, start, "se", -1000, -1000);
    expect(next.fontSize).toBe(MIN_FONT_SIZE);
  });
});
