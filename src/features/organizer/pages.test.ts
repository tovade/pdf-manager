import { describe, expect, it } from "vitest";

import {
  appendDocument,
  defaultName,
  isUnchanged,
  movePages,
  pagesOf,
  rangeKeys,
  removePages,
  rotatePages,
  toSpecs,
  type OrganizerPage,
} from "./pages";

const a = { id: "a", pageCount: 3 };
const b = { id: "b", pageCount: 2 };

/** "a0 a1 b0" style labels for readable assertions. */
const labels = (pages: readonly OrganizerPage[]) => pages.map((p) => `${p.documentId}${String(p.pageIndex)}`);

function key(pages: readonly OrganizerPage[], index: number): string {
  const page = pages[index];
  if (!page) throw new Error(`no page ${String(index)}`);
  return page.key;
}

const keys = (pages: readonly OrganizerPage[], ...indexes: number[]) =>
  new Set(indexes.map((i) => key(pages, i)));

describe("page list", () => {
  it("lists every page of every document, with unique keys", () => {
    const pages = pagesOf([a, b]);
    expect(labels(pages)).toEqual(["a0", "a1", "a2", "b0", "b1"]);
    expect(new Set(pages.map((p) => p.key)).size).toBe(5);
    const again = appendDocument(pages, a);
    expect(labels(again).slice(5)).toEqual(["a0", "a1", "a2"]);
    expect(new Set(again.map((p) => p.key)).size).toBe(8);
  });

  it("rotates selected pages and wraps around", () => {
    const pages = pagesOf([a]);
    const first = keys(pages, 0);
    let rotated = rotatePages(pages, first, -90);
    expect(rotated.map((p) => p.rotate)).toEqual([270, 0, 0]);
    rotated = rotatePages(rotatePages(rotated, first, 90), first, 90);
    expect(rotated.map((p) => p.rotate)).toEqual([90, 0, 0]);
  });

  it("removes pages", () => {
    const pages = pagesOf([a, b]);
    expect(labels(removePages(pages, keys(pages, 1, 3)))).toEqual(["a0", "a2", "b1"]);
  });

  it("moves a single page down (after the target) and up (before it)", () => {
    const pages = pagesOf([a, b]);
    const [a0, a2, b0] = [key(pages, 0), key(pages, 2), key(pages, 3)];
    expect(labels(movePages(pages, new Set([a0]), a0, b0))).toEqual(["a1", "a2", "b0", "a0", "b1"]);
    expect(labels(movePages(pages, new Set([b0]), b0, a0))).toEqual(["b0", "a0", "a1", "a2", "b1"]);
    expect(labels(movePages(pages, new Set([a2]), a2, a2))).toEqual(labels(pages));
  });

  it("moves a multi-selection as one block, keeping its order", () => {
    const pages = pagesOf([a, b]);
    const moving = keys(pages, 0, 2);
    expect(labels(movePages(pages, moving, key(pages, 0), key(pages, 4)))).toEqual([
      "a1",
      "b0",
      "b1",
      "a0",
      "a2",
    ]);
    // Dropping onto a page of the block itself is a no-op.
    expect(labels(movePages(pages, moving, key(pages, 0), key(pages, 2)))).toEqual(labels(pages));
  });

  it("selects shift-click ranges in either direction", () => {
    const pages = pagesOf([a, b]);
    const all = pages.map((p) => p.key);
    expect(rangeKeys(pages, key(pages, 3), key(pages, 1))).toEqual(all.slice(1, 4));
    expect(rangeKeys(pages, "gone", key(pages, 2))).toEqual([key(pages, 2)]);
  });

  it("builds the backend request", () => {
    const pages = pagesOf([b]);
    expect(toSpecs(rotatePages(pages, keys(pages, 1), 90))).toEqual([
      { documentId: "b", pageIndex: 0, rotate: 0 },
      { documentId: "b", pageIndex: 1, rotate: 90 },
    ]);
  });

  it("detects when nothing changed", () => {
    const pages = pagesOf([a]);
    expect(isUnchanged(pages, [a])).toBe(true);
    expect(isUnchanged(rotatePages(pages, keys(pages, 2), 90), [a])).toBe(false);
    expect(isUnchanged(removePages(pages, keys(pages, 2)), [a])).toBe(false);
    expect(isUnchanged(pagesOf([a, b]), [a, b])).toBe(false);
  });

  it("suggests names", () => {
    expect(defaultName([{ displayName: "Report" }], false)).toBe("Report (edited)");
    expect(defaultName([{ displayName: "Report" }], true)).toBe("Report");
    expect(defaultName([{ displayName: "A" }, { displayName: "B" }], true)).toBe("A (merged)");
  });
});
