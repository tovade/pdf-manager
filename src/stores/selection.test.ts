import { describe, expect, it } from "vitest";

import { applyClick } from "./selection";

const order = ["a", "b", "c", "d", "e"];
const none = { toggle: false, range: false };
const state = (ids: string[], anchor: string | null) => ({ selected: new Set(ids), anchor });

describe("applyClick", () => {
  it("plain click selects only the item", () => {
    const r = applyClick(state(["a", "b"], "a"), "c", order, none);
    expect([...r.selected]).toEqual(["c"]);
    expect(r.anchor).toBe("c");
  });

  it("toggle click adds and removes", () => {
    const added = applyClick(state(["a"], "a"), "c", order, { toggle: true, range: false });
    expect([...added.selected].sort()).toEqual(["a", "c"]);
    const removed = applyClick(added, "a", order, { toggle: true, range: false });
    expect([...removed.selected]).toEqual(["c"]);
  });

  it("shift click selects the range from the anchor in either direction", () => {
    const fwd = applyClick(state(["b"], "b"), "d", order, { toggle: false, range: true });
    expect([...fwd.selected]).toEqual(["b", "c", "d"]);
    expect(fwd.anchor).toBe("b");
    const back = applyClick(state(["d"], "d"), "a", order, { toggle: false, range: true });
    expect([...back.selected]).toEqual(["a", "b", "c", "d"]);
  });

  it("ctrl+shift extends the existing selection", () => {
    const r = applyClick(state(["a", "e"], "c"), "d", order, { toggle: true, range: true });
    expect([...r.selected].sort()).toEqual(["a", "c", "d", "e"]);
  });

  it("shift click without anchor behaves like a plain click", () => {
    const r = applyClick(state([], null), "b", order, { toggle: false, range: true });
    expect([...r.selected]).toEqual(["b"]);
  });
});
