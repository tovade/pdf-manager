import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAnnotationStore } from "@/features/annotations/store";
import { groupFields, parseWidget } from "@/features/forms/fields";
import { useFormStore } from "@/features/forms/store";
import type { Annotation } from "@/lib/api";

import { redoDoc, undoDoc, useDocHistory } from "./timeline";

// Saving is not under test (and needs Tauri).
vi.mock("@/lib/api", () => ({ commands: { saveFormValues: vi.fn(() => Promise.resolve(null)) } }));
vi.stubGlobal("window", { setTimeout: () => 0, clearTimeout: () => undefined });

const box = { view: [0, 0, 612, 792] as const, rotation: 0 };
const fields = groupFields(
  [{ subtype: "Widget", id: "1R", fieldName: "name", fieldType: "Tx", rect: [0, 0, 10, 10] }].flatMap(
    (r) => parseWidget(r, 0, box) ?? [],
  ),
);

const note = (id: string): Annotation => ({
  id,
  documentId: "d",
  pageIndex: 0,
  zIndex: 0,
  payload: { kind: "line", x1: 0, y1: 0, x2: 1, y2: 1, color: "#000000", width: 1 },
});

const items = () => Object.keys(useAnnotationStore.getState().docs.d?.items ?? {});
const name = () => useFormStore.getState().docs.d?.values.name;

describe("document undo timeline", () => {
  beforeEach(() => {
    useAnnotationStore.setState({ docs: {} });
    useFormStore.setState({ docs: {} });
    useDocHistory.setState({ docs: {} });
    useAnnotationStore.getState().load("d", []);
    useFormStore.getState().load("d", fields, []);
  });

  it("undoes and redoes annotation and form edits in the order they happened", () => {
    const a = note("a");
    useAnnotationStore.getState().commit("d", [{ id: "a", before: null, after: a }]);
    useFormStore.getState().change("d", [{ fieldName: "name", value: { kind: "text", value: "Ada" } }]);
    useAnnotationStore.getState().commit("d", [{ id: "b", before: null, after: note("b") }]);

    undoDoc("d");
    expect(items()).toEqual(["a"]);
    expect(name()).toBeDefined();
    undoDoc("d");
    expect(name()).toBeUndefined();
    expect(items()).toEqual(["a"]);
    undoDoc("d");
    expect(items()).toEqual([]);
    undoDoc("d"); // nothing left: no-op

    redoDoc("d");
    redoDoc("d");
    expect(items()).toEqual(["a"]);
    expect(name()).toBeDefined();
  });

  it("a new edit of either kind clears every redo step", () => {
    useAnnotationStore.getState().commit("d", [{ id: "a", before: null, after: note("a") }]);
    undoDoc("d");
    expect(useAnnotationStore.getState().docs.d?.redo).toHaveLength(1);
    useFormStore.getState().change("d", [{ fieldName: "name", value: { kind: "text", value: "x" } }]);
    expect(useAnnotationStore.getState().docs.d?.redo).toHaveLength(0);
    expect(useDocHistory.getState().docs.d?.redo).toHaveLength(0);
    redoDoc("d");
    expect(items()).toEqual([]);
  });
});
