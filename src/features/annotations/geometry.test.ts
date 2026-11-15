import { describe, expect, it } from "vitest";

import { CSS_PER_PT } from "@/features/viewer/layout";

import {
  arrowHead,
  cssToDisplay,
  displayRectToUser,
  displaySize,
  displayToCss,
  displayToUser,
  normalizeRotation,
  snap45,
  squareFrom,
  userRectToDisplay,
  userToDisplay,
  type PageBox,
  type Point,
} from "./geometry";

// US Letter with a non-zero origin (e.g. a CropBox), to catch offset bugs.
const view = [10, 20, 622, 812] as const; // 612 × 792
const box = (rotation: number): PageBox => ({ view, rotation });

const close = (a: Point, b: Point) => {
  expect(a[0]).toBeCloseTo(b[0], 6);
  expect(a[1]).toBeCloseTo(b[1], 6);
};

describe("normalizeRotation", () => {
  it("handles negatives and full turns", () => {
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(450)).toBe(90);
    expect(normalizeRotation(0)).toBe(0);
  });
});

describe("displaySize", () => {
  it("swaps width and height for 90/270", () => {
    expect(displaySize(box(0))).toEqual({ width: 612, height: 792 });
    expect(displaySize(box(90))).toEqual({ width: 792, height: 612 });
    expect(displaySize(box(180))).toEqual({ width: 612, height: 792 });
    expect(displaySize(box(270))).toEqual({ width: 792, height: 612 });
  });
});

describe("user ↔ display mapping", () => {
  // The user-space top-left corner of the unrotated page: (x0, y1).
  const topLeft: Point = [10, 812];
  const bottomLeft: Point = [10, 20];

  it("maps page corners like a viewer would display them", () => {
    // Unrotated: top-left of the page is the display origin.
    close(userToDisplay(box(0), topLeft), [0, 0]);
    close(userToDisplay(box(0), bottomLeft), [0, 792]);
    // Rotated 90° clockwise: the old top-left goes to the top-right.
    close(userToDisplay(box(90), topLeft), [792, 0]);
    close(userToDisplay(box(90), bottomLeft), [0, 0]);
    // 180°: top-left goes to bottom-right.
    close(userToDisplay(box(180), topLeft), [612, 792]);
    // 270°: top-left goes to bottom-left.
    close(userToDisplay(box(270), topLeft), [0, 612]);
  });

  it.each([0, 90, 180, 270])("round-trips at rotation %i", (rotation) => {
    for (const p of [
      [10, 20],
      [300.5, 400.25],
      [622, 812],
      [123, 789],
    ] as Point[]) {
      close(displayToUser(box(rotation), userToDisplay(box(rotation), p)), p);
    }
  });

  it.each([0.5, 1, 2.75])("is zoom independent (zoom %f)", (zoom) => {
    // A click at CSS px maps to the same user point regardless of zoom.
    const user: Point = [200, 300];
    const scale = CSS_PER_PT * zoom;
    const css = displayToCss(userToDisplay(box(90), user), scale);
    close(displayToUser(box(90), cssToDisplay(css, scale)), user);
  });
});

describe("rect conversion", () => {
  it.each([0, 90, 180, 270])("round-trips rects at rotation %i", (rotation) => {
    const r = { x: 50, y: 60, width: 100, height: 40 };
    const display = userRectToDisplay(box(rotation), r);
    // 90/270 swap the rect's extent.
    if (rotation % 180) expect([display.width, display.height]).toEqual([40, 100]);
    else expect([display.width, display.height]).toEqual([100, 40]);
    const back = displayRectToUser(box(rotation), display);
    expect(back.x).toBeCloseTo(r.x);
    expect(back.y).toBeCloseTo(r.y);
    expect(back.width).toBeCloseTo(r.width);
    expect(back.height).toBeCloseTo(r.height);
  });
});

describe("constraints", () => {
  it("snaps lines to 45°", () => {
    close(snap45([0, 0], [10, 1]), [Math.hypot(10, 1), 0]);
    const d = snap45([0, 0], [10, 9]);
    expect(d[0]).toBeCloseTo(d[1]);
  });

  it("makes squares in the drag direction", () => {
    expect(squareFrom([0, 0], [10, -4])).toEqual([10, -10]);
  });

  it("arrowheads are symmetric around the shaft", () => {
    const [l, r] = arrowHead([0, 0], [100, 0], 2);
    expect(l[0]).toBeCloseTo(r[0]);
    expect(l[1]).toBeCloseTo(-r[1]);
    expect(l[0]).toBeLessThan(100);
  });
});
