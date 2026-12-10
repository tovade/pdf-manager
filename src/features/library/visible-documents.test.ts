import { describe, expect, it } from "vitest";

import type { Document } from "@/lib/api";

import { snapThumbWidth } from "./thumbnail-url";
import { filterDocuments } from "./visible-documents";

const doc = (id: string, displayName: string, categoryId: string | null): Document => ({
  id,
  displayName,
  fileName: `${displayName}.pdf`,
  hash: id,
  pageCount: 1,
  format: "pdf",
  categoryId,
  sizeBytes: 1,
  parentDocumentId: null,
  createdAt: 0,
  updatedAt: 0,
  path: "",
  missing: false,
  external: false,
});

const docs = [doc("1", "Tax Return 2024", "tax"), doc("2", "Résumé", null), doc("3", "Lease", "home")];

describe("filterDocuments", () => {
  it("filters by view", () => {
    expect(filterDocuments(docs, { kind: "all" }, "").map((d) => d.id)).toEqual(["1", "2", "3"]);
    expect(filterDocuments(docs, { kind: "uncategorized" }, "").map((d) => d.id)).toEqual(["2"]);
    expect(filterDocuments(docs, { kind: "category", id: "home" }, "").map((d) => d.id)).toEqual(["3"]);
  });

  it("search is case/accent-insensitive and matches all terms", () => {
    expect(filterDocuments(docs, { kind: "all" }, "resume").map((d) => d.id)).toEqual(["2"]);
    expect(filterDocuments(docs, { kind: "all" }, "TAX 2024").map((d) => d.id)).toEqual(["1"]);
    expect(filterDocuments(docs, { kind: "all" }, "tax 2023")).toEqual([]);
  });

  it("snaps thumbnail widths to backend buckets", () => {
    expect(snapThumbWidth(50)).toBe(96);
    expect(snapThumbWidth(96)).toBe(96);
    expect(snapThumbWidth(150)).toBe(160);
    expect(snapThumbWidth(200)).toBe(240);
    expect(snapThumbWidth(300)).toBe(360);
    expect(snapThumbWidth(500)).toBe(512);
    expect(snapThumbWidth(900)).toBe(512);
  });
});
