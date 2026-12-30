import { afterEach, describe, expect, it, vi } from "vitest";
import { armTextPaste, pasteShortcut, takeTextPasteMode } from "./plain-paste-intent";

const shortcut = { key: "V", code: "KeyV", metaKey: true, ctrlKey: false,
  shiftKey: true, altKey: false, isComposing: false, defaultPrevented: false };

describe("paste as plain text", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("consumes a menu request only once and only for the current editor", () => {
    const current = {} as Element;
    armTextPaste(null, "plain");
    armTextPaste(current, "plain");
    expect(takeTextPasteMode({} as Element)).toBeUndefined();
    expect(takeTextPasteMode(current)).toBe("plain");
    expect(takeTextPasteMode(current)).toBeUndefined();
  });

  it("keeps regular paste intact after a cancelled shortcut or an empty clipboard", () => {
    vi.useFakeTimers();
    const current = {} as Element;
    pasteShortcut(current, shortcut);
    vi.advanceTimersByTime(900);
    expect(takeTextPasteMode(current)).toBeUndefined();
    armTextPaste(current, "plain");
    pasteShortcut(current, { ...shortcut, shiftKey: false });
    expect(takeTextPasteMode(current)).toBeUndefined();
    for (const flags of [{ defaultPrevented: true }, { isComposing: true },
      { metaKey: false }, { key: "b", code: "KeyB" }]) {
      pasteShortcut(current, { ...shortcut, ...flags });
      expect(takeTextPasteMode(current)).toBeUndefined();
    }
  });

  it("recognizes Cmd, Ctrl and a non-Latin key with the physical V code", () => {
    const current = {} as Element;
    for (const flags of [{}, { key: "◊" }, { key: "v", metaKey: false, ctrlKey: true }]) {
      pasteShortcut(current, { ...shortcut, ...flags });
      expect(takeTextPasteMode(current)).toBe("plain");
    }
  });

  it("distinguishes matching typography from plain text and ignores AltGr", () => {
    const editor = {} as Element;
    pasteShortcut(editor, { ...shortcut, altKey: true });
    expect(takeTextPasteMode(editor)).toBe("match");
    expect(takeTextPasteMode(editor)).toBeUndefined();
    pasteShortcut(editor, { ...shortcut, altKey: true, ctrlKey: true, metaKey: false });
    expect(takeTextPasteMode(editor)).toBeUndefined();
  });
});
