import { describe, expect, it } from "vitest";

import { findAddresses } from "./autolink";

const urls = (text: string) => findAddresses(text).map((f) => [text.slice(f.start, f.end), f.url]);

describe("findAddresses", () => {
  it("finds web addresses and drops sentence punctuation", () => {
    expect(urls("See https://example.com/docs?a=1&b=2. Thanks")).toEqual([
      ["https://example.com/docs?a=1&b=2", "https://example.com/docs?a=1&b=2"],
    ]);
    expect(urls("(visit www.example.org)")).toEqual([["www.example.org", "https://www.example.org"]]);
    expect(urls("http://a.b/c, and more")).toEqual([["http://a.b/c", "http://a.b/c"]]);
  });

  it("keeps balanced brackets that belong to the address", () => {
    expect(urls("https://en.wikipedia.org/wiki/Foo_(bar)")).toEqual([
      ["https://en.wikipedia.org/wiki/Foo_(bar)", "https://en.wikipedia.org/wiki/Foo_(bar)"],
    ]);
  });

  it("finds email addresses", () => {
    expect(urls("Mail jane.doe+news@mail.example.co.uk.")).toEqual([
      ["jane.doe+news@mail.example.co.uk", "mailto:jane.doe+news@mail.example.co.uk"],
    ]);
  });

  it("ignores things that only look like addresses", () => {
    expect(urls("https:// and www. and www.example and a@b and 3.5 kg")).toEqual([]);
    expect(urls("ftp://example.com file:///c:/x")).toEqual([]);
  });

  it("doesn't double up a user@host inside a web address", () => {
    expect(urls("https://user@example.com/x")).toEqual([
      ["https://user@example.com/x", "https://user@example.com/x"],
    ]);
  });

  it("handles long dot leaders linearly and still trims leading dots before emails", () => {
    const toc = `Chapter 1 ${".".repeat(10_000)} 42 ...ada@example.org`;
    expect(urls(toc)).toEqual([["ada@example.org", "mailto:ada@example.org"]]);
  });
});
