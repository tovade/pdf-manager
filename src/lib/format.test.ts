import { describe, expect, it } from "vitest";

import { formatBytes, pluralize } from "./format";

describe("formatBytes", () => {
  it("formats sizes with sensible precision", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(200 * 1024 * 1024)).toBe("200 MB");
  });
});

describe("pluralize", () => {
  it("picks singular or plural", () => {
    expect(pluralize(1, "PDF")).toBe("1 PDF");
    expect(pluralize(3, "PDF")).toBe("3 PDFs");
  });
});
