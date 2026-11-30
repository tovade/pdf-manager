import { describe, expect, it } from "vitest";

import { DEFAULT_PREFS, parsePrefs, resolveMode } from "./prefs";

describe("parsePrefs", () => {
  it("defaults when nothing is stored", () => {
    expect(parsePrefs(null, null)).toEqual(DEFAULT_PREFS);
  });

  it("reads stored prefs", () => {
    const raw = JSON.stringify({ mode: "dark", palette: "paper", darkPages: true });
    expect(parsePrefs(raw, null)).toEqual({ mode: "dark", palette: "paper", darkPages: true });
  });

  it("migrates the old mode-only key", () => {
    expect(parsePrefs(null, "light")).toEqual({ ...DEFAULT_PREFS, mode: "light" });
    expect(parsePrefs(null, "garbage")).toEqual(DEFAULT_PREFS);
  });

  it("prefers the new key over the old one", () => {
    expect(parsePrefs(JSON.stringify({ mode: "dark" }), "light").mode).toBe("dark");
  });

  it("drops unknown or malformed values", () => {
    const raw = JSON.stringify({ mode: "sepia", palette: "neon", darkPages: "yes" });
    expect(parsePrefs(raw, null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("{not json", "dark")).toEqual({ ...DEFAULT_PREFS, mode: "dark" });
  });
});

describe("resolveMode", () => {
  it("follows the system only for 'system'", () => {
    expect(resolveMode("system", true)).toBe("dark");
    expect(resolveMode("system", false)).toBe("light");
    expect(resolveMode("light", true)).toBe("light");
    expect(resolveMode("dark", false)).toBe("dark");
  });
});
