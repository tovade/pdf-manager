import { describe, expect, it } from "vitest";

import { ariaKeyshortcuts, comboKeys, formatCombo } from "./keys";

describe("formatCombo", () => {
  it("uses glyphs in macOS order", () => {
    expect(formatCombo(["mod", "shift", "Z"], true)).toBe("⇧⌘Z");
    expect(formatCombo(["mod", "Backspace"], true)).toBe("⌘⌫");
  });

  it("uses Ctrl+Shift+key elsewhere", () => {
    expect(formatCombo(["shift", "mod", "z"], false)).toBe("Ctrl+Shift+Z");
    expect(formatCombo(["Delete"], false)).toBe("Del");
    expect(formatCombo(["mod", "-"], false)).toBe("Ctrl+−");
  });
});

describe("comboKeys", () => {
  it("names special keys", () => {
    expect(comboKeys(["shift", "Arrows"], false)).toEqual(["Shift", "Arrow keys"]);
    expect(comboKeys(["ArrowUp"], true)).toEqual(["↑"]);
  });
});

describe("ariaKeyshortcuts", () => {
  it("maps mod to Meta or Control", () => {
    expect(ariaKeyshortcuts(["mod", "Z"], true)).toBe("Meta+Z");
    expect(ariaKeyshortcuts(["mod", "shift", "z"], false)).toBe("Control+Shift+Z");
  });
});
