import { describe, expect, it } from "vitest";

import type { Annotation } from "@/lib/api";

import { commit, emptyDoc, markSaved, MAX_HISTORY, nextZ, pendingSave, redo, undo } from "./history";

const ann = (id: string, x = 0, page = 0, z = 0): Annotation => ({
  id,
  documentId: "d",
  pageIndex: page,
  zIndex: z,
  payload: { kind: "line", x1: x, y1: 0, x2: 10, y2: 10, color: "#000", width: 1 },
});

describe("history", () => {
  it("add → undo → redo", () => {
    const a = ann("a");
    let doc = commit(emptyDoc(), [{ id: "a", before: null, after: a }]);
    expect(doc.items.a).toBe(a);
    doc = undo(doc);
    expect(doc.items.a).toBeUndefined();
    expect(doc.redo).toHaveLength(1);
    doc = redo(doc);
    expect(doc.items.a).toBe(a);
    expect(doc.undo).toHaveLength(1);
  });

  it("a new commit clears redo", () => {
    let doc = commit(emptyDoc(), [{ id: "a", before: null, after: ann("a") }]);
    doc = undo(doc);
    doc = commit(doc, [{ id: "b", before: null, after: ann("b") }]);
    expect(doc.redo).toHaveLength(0);
    expect(redo(doc)).toBe(doc);
  });

  it("multi-item commands undo atomically", () => {
    const a = ann("a");
    const b = ann("b");
    let doc = emptyDoc([a, b]);
    doc = commit(doc, [
      { id: "a", before: a, after: null },
      { id: "b", before: b, after: null },
    ]);
    expect(Object.keys(doc.items)).toEqual([]);
    doc = undo(doc);
    expect(Object.keys(doc.items).sort()).toEqual(["a", "b"]);
  });

  it("ignores no-op commands and caps history length", () => {
    const a = ann("a");
    const doc = emptyDoc([a]);
    expect(commit(doc, [{ id: "a", before: a, after: a }])).toBe(doc);
    let d = doc;
    let prev = a;
    for (let i = 0; i < MAX_HISTORY + 20; i++) {
      const next = ann("a", i + 1);
      d = commit(d, [{ id: "a", before: prev, after: next }]);
      prev = next;
    }
    expect(d.undo).toHaveLength(MAX_HISTORY);
  });
});

describe("autosave bookkeeping", () => {
  it("collects upserts and deletes and clears only what was saved", () => {
    const a = ann("a");
    const b = ann("b");
    let doc = commit(emptyDoc([b]), [
      { id: "a", before: null, after: a },
      { id: "b", before: b, after: null },
    ]);
    const { upserts, deletes, snapshot } = pendingSave(doc);
    expect(upserts).toEqual([a]);
    expect(deletes).toEqual(["b"]);

    // "a" is edited again while the save is in flight: it must stay dirty.
    const a2 = ann("a", 5);
    doc = commit(doc, [{ id: "a", before: a, after: a2 }]);
    doc = markSaved(doc, snapshot);
    expect([...doc.dirty]).toEqual(["a"]);
  });

  it("undo marks the reverted item dirty so the revert is saved too", () => {
    const a = ann("a");
    let doc = commit(emptyDoc(), [{ id: "a", before: null, after: a }]);
    doc = markSaved(doc, pendingSave(doc).snapshot);
    expect(doc.dirty.size).toBe(0);
    doc = undo(doc);
    expect(pendingSave(doc).deletes).toEqual(["a"]);
  });

  it("nextZ stacks new items on top per page", () => {
    const doc = emptyDoc([ann("a", 0, 0, 3), ann("b", 0, 1, 9)]);
    expect(nextZ(doc, 0)).toBe(4);
    expect(nextZ(doc, 2)).toBe(0);
  });

  it("keeps byPage sorted by zIndex and preserves references for untouched pages", () => {
    const p0a = ann("p0a", 0, 0, 5);
    const p0b = ann("p0b", 0, 0, 1);
    const p1 = ann("p1", 0, 1, 2);
    const doc = emptyDoc([p0a, p0b, p1]);
    expect(doc.byPage[0]?.map((a) => a.id)).toEqual(["p0b", "p0a"]);
    const page1Ref = doc.byPage[1];

    const p0c = ann("p0c", 0, 0, 3);
    const next = commit(doc, [{ id: "p0c", before: null, after: p0c }]);
    expect(next.byPage[0]?.map((a) => a.id)).toEqual(["p0b", "p0c", "p0a"]);
    expect(next.byPage[1]).toBe(page1Ref);

    const undone = undo(next);
    expect(undone.byPage[0]?.map((a) => a.id)).toEqual(["p0b", "p0a"]);
    expect(undone.byPage[1]).toBe(page1Ref);
  });
});
