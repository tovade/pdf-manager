import { describe, expect, it } from "vitest";

import {
  baselineOffset,
  layoutTextBox,
  LINE_HEIGHT,
  TEXT_PADDING,
  textBoxHeight,
  wrapText,
} from "./text-layout";

// Monospace stand-in: every character is 10pt wide.
const mono = (s: string) => s.length * 10;

describe("wrapText", () => {
  it("keeps short text on one line", () => {
    expect(wrapText("hello", 100, mono)).toEqual(["hello"]);
  });

  it("wraps at word boundaries and drops the space at the break", () => {
    expect(wrapText("aaa bbb ccc", 75, mono)).toEqual(["aaa bbb", "ccc"]);
  });

  it("honors explicit newlines, including empty lines", () => {
    expect(wrapText("one\n\ntwo", 100, mono)).toEqual(["one", "", "two"]);
  });

  it("breaks words longer than the line", () => {
    expect(wrapText("abcdefghij", 40, mono)).toEqual(["abcd", "efgh", "ij"]);
    expect(wrapText("hi abcdefghij", 40, mono)).toEqual(["hi", "abcd", "efgh", "ij"]);
  });

  it("never produces a line wider than the box (except single chars)", () => {
    const lines = wrapText("The quick brown fox jumps over the lazy dog again and again", 120, mono);
    expect(lines.every((l) => mono(l) <= 120)).toBe(true);
    expect(lines.join(" ")).toBe("The quick brown fox jumps over the lazy dog again and again");
  });
});

describe("box metrics", () => {
  it("computes heights and baselines consistently", () => {
    expect(textBoxHeight(2, 10)).toBeCloseTo(TEXT_PADDING * 2 + 2 * 10 * LINE_HEIGHT);
    expect(baselineOffset(1, 10) - baselineOffset(0, 10)).toBeCloseTo(10 * LINE_HEIGHT);
    const { lines, height } = layoutTextBox("aaa bbb", 40 + TEXT_PADDING * 2, 12, mono);
    expect(lines).toEqual(["aaa", "bbb"]);
    expect(height).toBeCloseTo(textBoxHeight(2, 12));
  });
});
