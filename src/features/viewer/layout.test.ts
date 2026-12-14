import { describe, expect, it } from "vitest";

import {
  anchorAt,
  CSS_PER_PT,
  fitZoom,
  outputScale,
  PAGE_GAP,
  PAGE_PADDING,
  pageAt,
  pageOffsets,
  scrollTopFor,
  wheelZoomFactor,
  zoomIn,
  zoomOut,
} from "./layout";

const letter = { width: 612, height: 792 };
const landscape = { width: 792, height: 612 };

describe("zoom steps", () => {
  it("steps to the next level and clamps", () => {
    expect(zoomIn(1)).toBe(1.1);
    expect(zoomIn(1.05)).toBe(1.1);
    expect(zoomOut(1)).toBe(0.9);
    expect(zoomIn(5)).toBe(5);
    expect(zoomOut(0.25)).toBe(0.25);
  });
});

describe("wheelZoomFactor", () => {
  it("follows a pinch exactly (deltaY = -100 ln scale)", () => {
    for (const scale of [0.9, 0.98, 1.01, 1.25]) {
      expect(wheelZoomFactor(-100 * Math.log(scale), 0, true)).toBeCloseTo(scale, 10);
    }
  });

  it("small pinch steps accumulate instead of vanishing", () => {
    // 20 tiny pinch events of +1% each should zoom ~22%, not stay at 100%.
    let z = 1;
    for (let i = 0; i < 20; i++) z *= wheelZoomFactor(-100 * Math.log(1.01), 0, true);
    expect(z).toBeCloseTo(1.01 ** 20, 10);
  });

  it("uses a gentler curve for a mouse wheel notch", () => {
    expect(wheelZoomFactor(100, 0, false)).toBeCloseTo(Math.exp(-0.2));
    expect(wheelZoomFactor(-3, 1, false)).toBeCloseTo(Math.exp(0.15));
  });
});

describe("fitZoom", () => {
  it("fits the widest page to the viewport width", () => {
    const vw = 612 * CSS_PER_PT + PAGE_PADDING * 2;
    expect(fitZoom("width", [letter], vw, 500)).toBeCloseTo(1);
    // A wider landscape page determines the fit.
    expect(fitZoom("width", [letter, landscape], vw, 500)).toBeCloseTo(612 / 792);
  });

  it("fit page also respects height", () => {
    const vh = 792 * CSS_PER_PT * 0.5 + PAGE_PADDING * 2;
    expect(fitZoom("page", [letter], 5000, vh)).toBeCloseTo(0.5);
  });
});

describe("page offsets", () => {
  it("stacks pages with gaps and padding", () => {
    const { offsets, total } = pageOffsets([letter, letter], 1);
    const h = 792 * CSS_PER_PT;
    expect(offsets).toEqual([PAGE_PADDING, PAGE_PADDING + h + PAGE_GAP]);
    expect(total).toBeCloseTo(PAGE_PADDING * 2 + h * 2 + PAGE_GAP);
  });

  it("pageAt finds the containing page", () => {
    const offsets = [24, 1100, 2200];
    expect(pageAt(offsets, 0)).toBe(0);
    expect(pageAt(offsets, 1099)).toBe(0);
    expect(pageAt(offsets, 1100)).toBe(1);
    expect(pageAt(offsets, 99999)).toBe(2);
  });
});

describe("scroll anchoring", () => {
  it("keeps the same point under the anchor across zoom changes", () => {
    const pages = Array.from({ length: 50 }, (_, i) => (i % 3 ? letter : landscape));
    const scrollTop = 12_345;
    const anchor = anchorAt(pages, 1, scrollTop, 200);
    // Round-trip at the same zoom is exact.
    expect(scrollTopFor(pages, 1, anchor)).toBeCloseTo(scrollTop);
    // At 2x the anchor is on the same page, same fraction.
    const zoomed = scrollTopFor(pages, 2, anchor);
    const again = anchorAt(pages, 2, zoomed, 200);
    expect(again.page).toBe(anchor.page);
    expect(again.fraction).toBeCloseTo(anchor.fraction);

    // Precomputed offsets match on-the-fly computation identically.
    const { offsets } = pageOffsets(pages, 2);
    expect(scrollTopFor(pages, 2, anchor, offsets)).toBe(zoomed);
    expect(anchorAt(pages, 2, zoomed, 200, offsets)).toEqual(again);
  });
});

describe("outputScale", () => {
  it("uses devicePixelRatio unless the bitmap gets too large", () => {
    expect(outputScale(800, 1000, 2)).toBe(2);
    const capped = outputScale(4000, 5000, 2, 16_000_000);
    expect(capped).toBeLessThan(2);
    expect(4000 * 5000 * capped * capped).toBeCloseTo(16_000_000);
  });
});
