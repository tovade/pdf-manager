import { describe, expect, it } from "vitest";

import {
  acceptsKeystroke,
  calculate,
  formatDate,
  formatValue,
  parseDate,
  parseScripts,
  toNumber,
} from "./acrobat";

const fmt = (script: string, value: string) => {
  const { format } = parseScripts({ Format: [script] });
  if (!format) throw new Error(`not parsed: ${script}`);
  return formatValue(format, value);
};

describe("Acrobat scripts", () => {
  it("parses formats, keystrokes and calculations, and flags anything else", () => {
    const s = parseScripts({
      Format: ['AFNumber_Format(2, 0, 0, 0, "€", false);'],
      Keystroke: ['AFNumber_Keystroke(2, 0, 0, 0, "€", false);'],
      Calculate: ['AFSimple_Calculate("SUM", new Array ("a", "b.c"));'],
    });
    expect(s.format).toMatchObject({ kind: "number", decimals: 2, currency: "€", prepend: false });
    expect(s.keystroke).toBe("number");
    expect(s.calculate).toEqual({ op: "SUM", fields: ["a", "b.c"] });
    expect(s.unsupported).toBe(false);
    expect(parseScripts({ Calculate: ['AFSimple_Calculate("AVG", "x, y");'] }).calculate?.fields).toEqual([
      "x",
      "y",
    ]);
    expect(parseScripts({ Format: ["event.value = event.value.toUpperCase();"] }).unsupported).toBe(true);
    expect(parseScripts({}).unsupported).toBe(false);
  });

  it("formats numbers with separators, currency and negative styles", () => {
    expect(fmt('AFNumber_Format(2, 0, 0, 0, "$", true);', "1234.5")).toBe("$1,234.50");
    expect(fmt('AFNumber_Format(0, 1, 0, 0, "", true);', "1234.56")).toBe("1235");
    expect(fmt('AFNumber_Format(2, 2, 0, 0, " €", false);', "1234,5")).toBe("1.234,50 €");
    expect(fmt('AFNumber_Format(2, 0, 2, 0, "$", true);', "-12")).toBe("($12.00)");
    expect(fmt('AFNumber_Format(2, 0, 0, 0, "", true);', "abc")).toBeNull();
    expect(fmt("AFPercent_Format(1, 0);", "0.125")).toBe("12.5%");
  });

  it("formats special numbers only when the digits fit", () => {
    expect(fmt("AFSpecial_Format(2);", "5551234567")).toBe("(555) 123-4567");
    expect(fmt("AFSpecial_Format(3);", "123 45 6789")).toBe("123-45-6789");
    expect(fmt("AFSpecial_Format(1);", "123456789")).toBe("12345-6789");
    expect(fmt("AFSpecial_Format(0);", "1234")).toBeNull();
  });

  it("reads and formats dates and times", () => {
    expect(fmt('AFDate_FormatEx("dd.mm.yyyy");', "2024-03-07")).toBe("07.03.2024");
    expect(fmt('AFDate_FormatEx("mmm d, yyyy");', "3/7/24")).toBe("Mar 7, 2024");
    expect(fmt("AFDate_Format(1);", "March 7 2024")).toBe("3/7/24");
    expect(fmt('AFDate_FormatEx("dd/mm/yyyy");', "31/12/2023")).toBe("31/12/2023");
    expect(fmt('AFDate_FormatEx("mm/dd/yyyy");', "13/45/2023")).toBeNull();
    expect(fmt("AFTime_Format(1);", "14:05")).toBe("2:05 pm");
    expect(formatDate(new Date(2024, 0, 2, 9, 3), "yyyy-mm-dd HH:MM")).toBe("2024-01-02 09:03");
    expect(parseDate("", "mm/dd/yyyy")).toBeNull();
  });

  it("reads numbers like Acrobat", () => {
    expect(toNumber("$1,234.50")).toBe(1234.5);
    expect(toNumber("(12)")).toBe(-12);
    expect(toNumber("1.234,5", 2)).toBe(1234.5);
    expect(toNumber("")).toBeNull();
  });

  it("filters keystrokes", () => {
    expect(acceptsKeystroke("number", "-1,234.5")).toBe(true);
    expect(acceptsKeystroke("number", "12a")).toBe(false);
    expect(acceptsKeystroke("special", "(555) 123-4567")).toBe(true);
    expect(acceptsKeystroke(null, "anything")).toBe(true);
  });

  it("calculates sums, averages, products and extremes (empty counts as 0)", () => {
    const values: Record<string, string> = { a: "1.1", b: "2.2", c: "" };
    const get = (n: string) => values[n] ?? "";
    expect(calculate({ op: "SUM", fields: ["a", "b"] }, get)).toBe("3.3");
    expect(calculate({ op: "AVG", fields: ["a", "b", "c"] }, get)).toBe("1.1");
    expect(calculate({ op: "PRD", fields: ["a", "b"] }, get)).toBe("2.42");
    expect(calculate({ op: "MIN", fields: ["a", "b"] }, get)).toBe("1.1");
    expect(calculate({ op: "MAX", fields: [] }, get)).toBe("0");
  });
});
