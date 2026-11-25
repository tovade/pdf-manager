import { describe, expect, it } from "vitest";

import { MAX_NAME_BYTES, nameKey, validateDisplayName } from "./names";

// Same cases as the Rust tests in storage/naming.rs, so the two stay in sync.
describe("validateDisplayName", () => {
  it("accepts and normalizes", () => {
    expect(validateDisplayName("  Report 2024  ")).toEqual({ ok: true, name: "Report 2024" });
    expect(validateDisplayName("Invoice.PDF")).toEqual({ ok: true, name: "Invoice" });
    expect(validateDisplayName("Deck.pptx")).toEqual({ ok: true, name: "Deck" });
    expect(validateDisplayName("v1.docx.bak")).toEqual({ ok: true, name: "v1.docx.bak" });
    expect(validateDisplayName("v1.2 notes")).toEqual({ ok: true, name: "v1.2 notes" });
    expect(validateDisplayName("Café")).toEqual({ ok: true, name: "Café" });
    expect(validateDisplayName("CONTRACT").ok).toBe(true);
  });

  it.each([
    "",
    "   ",
    ".pdf",
    ".",
    "..",
    "a/b",
    "a\\b",
    "what?",
    "x:y",
    "a*",
    "pipe|",
    'quote"',
    "<tag>",
    "trailing.",
    "CON",
    "nul",
    "com1.backup",
    "LPT9",
    "tab\tname",
  ])("rejects %j", (bad) => {
    expect(validateDisplayName(bad).ok).toBe(false);
  });

  it("enforces the byte limit", () => {
    expect(validateDisplayName("a".repeat(MAX_NAME_BYTES)).ok).toBe(true);
    expect(validateDisplayName("a".repeat(MAX_NAME_BYTES + 1)).ok).toBe(false);
    // 2-byte characters count double.
    expect(validateDisplayName("é".repeat(MAX_NAME_BYTES / 2 + 1)).ok).toBe(false);
  });

  it("lists offending characters", () => {
    const r = validateDisplayName("a?b*c?");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("Name can't contain ? *");
  });
});

describe("nameKey", () => {
  it("is case-insensitive", () => {
    expect(nameKey("Report")).toBe(nameKey("REPORT"));
    expect(nameKey("x")).toBe("x.pdf");
    expect(nameKey("X", "docx")).toBe("x.docx");
  });
});
