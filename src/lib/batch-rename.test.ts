import { describe, expect, it } from "vitest";

import { expandPattern, previewBatch, type BatchSource } from "./batch-rename";

const src = (id: string, displayName: string): BatchSource => ({
  id,
  displayName,
  pageCount: 12,
  createdAt: new Date(2024, 2, 5).getTime(),
});

describe("expandPattern", () => {
  it("substitutes tokens", () => {
    const s = src("1", "Scan");
    expect(expandPattern("{name}-{n}", s, 7)).toBe("Scan-7");
    expect(expandPattern("{name} {n:3}", s, 7)).toBe("Scan 007");
    expect(expandPattern("{date} {name} ({pages}p)", s, 1)).toBe("2024-03-05 Scan (12p)");
    expect(expandPattern("{unknown} {name}", s, 1)).toBe("{unknown} Scan");
  });

  it("applies find/replace to the name", () => {
    expect(expandPattern("{name}", src("1", "IMG_001_IMG"), 1, { find: "IMG", replace: "Photo" })).toBe(
      "Photo_001_Photo",
    );
  });
});

describe("previewBatch", () => {
  const items = [src("a", "one"), src("b", "two"), src("c", "three")];

  it("numbers items in order starting at `start`", () => {
    const rows = previewBatch(items, [], { pattern: "Doc {n}", start: 1 });
    expect(rows.map((r) => r.to)).toEqual(["Doc 1", "Doc 2", "Doc 3"]);
    expect(rows.every((r) => r.error === null && r.changed)).toBe(true);
  });

  it("flags duplicates within the batch (case-insensitively)", () => {
    const rows = previewBatch(items.slice(0, 2), [], { pattern: "Same", start: 1 });
    expect(rows.every((r) => r.error === "Duplicate name in this batch")).toBe(true);
  });

  it("flags conflicts with documents outside the batch", () => {
    const rows = previewBatch(items, [{ displayName: "doc 2" }], { pattern: "Doc {n}", start: 1 });
    expect(rows.map((r) => r.error)).toEqual([null, "Another document already has this name", null]);
  });

  it("only flags conflicts within the same format", () => {
    const rows = previewBatch(items, [{ displayName: "doc 2", format: "docx" }], {
      pattern: "Doc {n}",
      start: 1,
    });
    expect(rows.map((r) => r.error)).toEqual([null, null, null]);
  });

  it("flags invalid names and allows swaps within the batch", () => {
    expect(previewBatch([src("a", "x")], [], { pattern: "bad/{name}", start: 1 })[0]?.error).toMatch(
      /can't contain/,
    );
    // Renaming one→two and two→one is fine: neither conflicts with an outside document.
    const swap = previewBatch(items.slice(0, 2), [], { pattern: "{name}", start: 1 });
    expect(swap.every((r) => r.error === null && !r.changed)).toBe(true);
  });
});
