import { describe, expect, it } from "vitest";

import { navigate } from "./navigation";

describe("navigate", () => {
  // 10 items in a 4-column grid:  0 1 2 3 / 4 5 6 7 / 8 9
  it("moves within a grid", () => {
    expect(navigate(5, "ArrowRight", 10, 4, 8)).toBe(6);
    expect(navigate(5, "ArrowLeft", 10, 4, 8)).toBe(4);
    expect(navigate(5, "ArrowDown", 10, 4, 8)).toBe(9);
    expect(navigate(5, "ArrowUp", 10, 4, 8)).toBe(1);
    expect(navigate(7, "ArrowDown", 10, 4, 8)).toBe(9); // clamps to last
    expect(navigate(1, "ArrowUp", 10, 4, 8)).toBe(0); // clamps to first
    expect(navigate(5, "Home", 10, 4, 8)).toBe(0);
    expect(navigate(5, "End", 10, 4, 8)).toBe(9);
    expect(navigate(0, "PageDown", 10, 4, 8)).toBe(8);
  });

  it("ignores left/right in a list", () => {
    expect(navigate(2, "ArrowRight", 10, 1, 5)).toBeNull();
    expect(navigate(2, "ArrowDown", 10, 1, 5)).toBe(3);
  });

  it("starts at the edges when nothing is focused", () => {
    expect(navigate(-1, "ArrowDown", 10, 4, 8)).toBe(0);
    expect(navigate(-1, "End", 10, 4, 8)).toBe(9);
    expect(navigate(-1, "a", 10, 4, 8)).toBeNull();
    expect(navigate(0, "ArrowDown", 0, 4, 8)).toBeNull();
  });
});
