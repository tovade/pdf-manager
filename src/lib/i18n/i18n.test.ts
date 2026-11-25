import { describe, expect, it } from "vitest";

import { colorName, interpolate, t, tMaybe } from ".";
import { en } from "./locales/en";

describe("t", () => {
  it("returns plain messages", () => {
    expect(t("common.cancel")).toBe("Cancel");
  });

  it("fills placeholders", () => {
    expect(t("library.importTooltip", { title: "Taxes" })).toBe("Import documents into Taxes");
  });

  it("picks the plural form from count and formats numbers", () => {
    expect(t("common.pdfs", { count: 1 })).toBe("1 PDF");
    expect(t("common.pdfs", { count: 3 })).toBe("3 PDFs");
    expect(t("common.pdfs", { count: 1200 })).toBe("1,200 PDFs");
  });

  it("handles plurals with extra placeholders", () => {
    expect(t("library.moved", { count: 2, target: "Taxes" })).toBe("Moved 2 documents to Taxes");
  });
});

describe("interpolate", () => {
  it("keeps unknown placeholders", () => {
    expect(interpolate("{a} and {b}", { a: "x" })).toBe("x and {b}");
  });
});

describe("tMaybe / colorName", () => {
  it("looks up runtime keys", () => {
    expect(tMaybe("common.cancel")).toBe("Cancel");
    expect(tMaybe("common.nope")).toBeUndefined();
    expect(tMaybe("common")).toBeUndefined();
  });

  it("names palette colors and falls back to the hex code", () => {
    expect(colorName("#DC2626")).toBe("Red");
    expect(colorName("#123456")).toBe("#123456");
  });
});

describe("catalog", () => {
  it("has an `other` form in every plural and no empty messages", () => {
    const walk = (node: unknown, path: string): void => {
      if (typeof node === "string") {
        expect(node.trim(), path).not.toBe("");
        return;
      }
      const record = node as Record<string, unknown>;
      if ("one" in record) expect(typeof record.other, path).toBe("string");
      for (const [k, v] of Object.entries(record)) walk(v, path ? `${path}.${k}` : k);
    };
    walk(en, "");
  });
});
