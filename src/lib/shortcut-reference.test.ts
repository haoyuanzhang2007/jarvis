import { describe, expect, it } from "vitest";
import { shortcutKeys, shortcutReference } from "./shortcut-reference";

describe("desktop keyboard help", () => {
  it("prints one keycap per modifier and one for the final key", () => {
    expect(shortcutKeys("Mod+Shift+P", true)).toEqual(["⌘", "⇧", "P"]);
    expect(shortcutKeys("Ctrl+Shift+Tab", true)).toEqual(["⌃", "⇧", "⇥"]);
    expect(shortcutKeys("Mod+Alt+F", false)).toEqual(["Ctrl", "Alt", "F"]);
    expect(shortcutKeys("Space", true)).toEqual(["Space"]);
    expect(shortcutReference("", true, true).every(row => row.keys.every(key => key.length > 0))).toBe(true);
  });
  it("accepts glyphs, English command notation, and Chinese labels", () => {
    for (const query of ["cmd+shift+t", "⌘⇧T", "恢复标签"]) {
      expect(shortcutReference(query, true, true).map(row => row.id)).toContain("restore-tab");
    }
    expect(shortcutReference("ctrl+alt+f", false, true).map(row => row.id)).toContain("replace-in-page");
    expect(shortcutReference("查找", false, true).map(row => row.id)).toContain("find-in-page");
  });
  it("omits unavailable creation and AI shortcuts for guests", () => {
    const ids = shortcutReference("", true, false).map(row => row.id);
    for (const id of ["new-page", "ask-inline", "toggle-ai"]) expect(ids).not.toContain(id);
    expect(ids).toContain("search");
  });
});
