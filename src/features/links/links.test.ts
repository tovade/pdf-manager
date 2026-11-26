import { describe, expect, it } from "vitest";

import { destFraction, linkLabel, parseExplicitDest, parseLink } from "./links";

const box = { view: [0, 0, 600, 800] as const, rotation: 0 };

describe("parseLink", () => {
  it("reads web links and normalizes the rect", () => {
    const link = parseLink(
      { annotationType: 2, id: "5R", rect: [100, 200, 50, 180], url: "https://example.com/" },
      3,
      box,
    );
    expect(link).toEqual({
      id: "5R",
      pageIndex: 3,
      rect: [50, 180, 100, 200],
      box,
      target: { kind: "url", url: "https://example.com/" },
    });
  });

  it("reads internal destinations and named actions", () => {
    expect(parseLink({ annotationType: 2, rect: [0, 0, 1, 1], dest: "chapter1" }, 0, box)?.target).toEqual({
      kind: "dest",
      dest: "chapter1",
    });
    expect(parseLink({ annotationType: 2, rect: [0, 0, 1, 1], action: "NextPage" }, 0, box)?.target).toEqual({
      kind: "action",
      action: "NextPage",
    });
  });

  it("ignores other annotations, unsafe schemes and empty rects", () => {
    expect(parseLink({ annotationType: 20, rect: [0, 0, 1, 1], url: "https://a.b" }, 0, box)).toBeNull();
    expect(
      parseLink({ annotationType: 2, rect: [0, 0, 1, 1], url: "file:///etc/passwd" }, 0, box),
    ).toBeNull();
    expect(parseLink({ annotationType: 2, rect: [0, 0, 0, 5], url: "https://a.b" }, 0, box)).toBeNull();
    expect(parseLink({ annotationType: 2, rect: [0, 0, 1, 1] }, 0, box)).toBeNull();
    expect(parseLink(null, 0, box)).toBeNull();
  });
});

describe("destinations", () => {
  it("reads explicit destination types", () => {
    const ref = { num: 4, gen: 0 };
    expect(parseExplicitDest([ref, { name: "XYZ" }, 72, 700, null])).toEqual({
      page: ref,
      left: 72,
      top: 700,
    });
    expect(parseExplicitDest([ref, { name: "FitH" }, 500])).toEqual({ page: ref, left: null, top: 500 });
    expect(parseExplicitDest([ref, { name: "FitR" }, 10, 20, 30, 40])).toEqual({
      page: ref,
      left: 10,
      top: 40,
    });
    expect(parseExplicitDest([ref, { name: "Fit" }])).toEqual({ page: ref, left: null, top: null });
    expect(parseExplicitDest([])).toBeNull();
  });

  it("maps the destination's top to a fraction of the displayed page", () => {
    expect(destFraction(box, null, 800)).toBe(0);
    expect(destFraction(box, null, 200)).toBe(0.75);
    expect(destFraction(box, null, null)).toBe(0);
    // Rotated 90°: user x becomes display y.
    expect(destFraction({ view: [0, 0, 600, 800], rotation: 90 }, 300, 0)).toBe(0.5);
  });
});

it("shows mail links without the scheme", () => {
  expect(linkLabel("mailto:a@b.c")).toBe("a@b.c");
  expect(linkLabel("https://a.b")).toBe("https://a.b");
});
