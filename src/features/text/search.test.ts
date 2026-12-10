import { describe, expect, it } from "vitest";

import { buildPageText, findInPage, hasText, matchRanges, matchTop, queryPattern } from "./search";

const find = (runs: Parameters<typeof buildPageText>[0], query: string) => {
  const page = buildPageText(runs);
  const pattern = queryPattern(query);
  return pattern ? findInPage(page, pattern).map((m) => page.text.slice(m.start, m.end)) : [];
};

describe("search", () => {
  it("ignores case and accents", () => {
    expect(find([{ str: "Café CAFE cafe" }], "cafe")).toEqual(["Café", "CAFE", "cafe"]);
    expect(find([{ str: "Résumé" }], "RÉSUMÉ")).toEqual(["Résumé"]);
  });

  it("matches phrases across lines and whitespace", () => {
    expect(find([{ str: "total", hasEOL: true }, { str: "amount due" }], "total  amount")).toEqual([
      "total amount",
    ]);
    expect(find([{ str: "Hello" }, { str: " world" }], "hello world")).toEqual(["Hello world"]);
  });

  it("treats regex characters literally and blank queries as nothing", () => {
    expect(find([{ str: "a+b (c) a.b" }], "a+b")).toEqual(["a+b"]);
    expect(find([{ str: "a+b (c)" }], "(c)")).toEqual(["(c)"]);
    expect(find([{ str: "anything" }], "   ")).toEqual([]);
  });

  it("keeps offsets right when folding changes lengths", () => {
    // Decomposed accents fold away; offsets still map to the original text.
    const page = buildPageText([{ str: "été ete" }]);
    const pattern = queryPattern("ete");
    const hits = pattern ? findInPage(page, pattern) : [];
    expect(hits.map((m) => page.text.slice(m.start, m.end))).toEqual(["été", "ete"]);
  });

  it("splits a match into runs and finds its top", () => {
    const page = buildPageText([
      { str: "Invoice", hasEOL: true, transform: [12, 0, 0, 12, 72, 700], height: 12 },
      { str: "number 42", transform: [10, 0, 0, 10, 72, 680], height: 10 },
    ]);
    const pattern = queryPattern("invoice number");
    const [match] = pattern ? findInPage(page, pattern) : [];
    expect(match).toBeDefined();
    if (!match) return;
    const ranges = matchRanges(page, match);
    expect(ranges).toEqual([
      { run: 0, from: 0, to: 7 },
      { run: 1, from: 0, to: 6 },
    ]);
    expect(matchTop(page, ranges)).toEqual({ left: 72, top: 712 });
  });

  it("knows when a page has no text (a scan)", () => {
    expect(hasText(buildPageText([]))).toBe(false);
    expect(hasText(buildPageText([{ str: " ", hasEOL: true }]))).toBe(false);
    expect(hasText(buildPageText([{ str: "x" }]))).toBe(true);
  });

  it("handles empty runs and repeated cached searches accurately", () => {
    const page = buildPageText([{ str: "" }, { str: "Hello", hasEOL: true }, { str: "" }, { str: "Café" }]);
    const p1 = queryPattern("hello");
    const p2 = queryPattern("cafe");
    const m1 = p1 ? findInPage(page, p1) : [];
    const m2 = p2 ? findInPage(page, p2) : [];
    expect(m1).toEqual([{ start: 0, end: 5 }]);
    expect(m2).toEqual([{ start: 6, end: 10 }]);
    expect(m1[0] ? matchRanges(page, m1[0]) : []).toEqual([{ run: 1, from: 0, to: 5 }]);
    expect(m2[0] ? matchRanges(page, m2[0]) : []).toEqual([{ run: 3, from: 0, to: 4 }]);
  });
});
