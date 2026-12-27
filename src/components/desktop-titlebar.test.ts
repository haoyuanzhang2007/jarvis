import { describe, it, expect } from "vitest";
import { zoomStep } from "./desktop-titlebar";
import { isPageFindKey } from "@/lib/editor-events";

describe("desktop window shortcuts", () => {
  const command = {
    key: "=",
    code: "Equal",
    ctrlKey: false,
    altKey: false,
    metaKey: true,
    shiftKey: false,
    isComposing: false,
  };
  it("covers +, non-shifted =, keypad, minus and reset", () => {
    expect(zoomStep(command)).toBe(1);
    expect(zoomStep({ ...command, key: "+", shiftKey: true })).toBe(1);
    expect(zoomStep({ ...command, key: "+", code: "NumpadAdd" })).toBe(1);
    expect(zoomStep({ ...command, key: "-", code: "Minus" })).toBe(-1);
    expect(zoomStep({ ...command, key: "-", code: "NumpadSubtract" })).toBe(-1);
    expect(zoomStep({ ...command, key: "0", code: "Digit0" })).toBe(0);
  });
  it("does not intercept input methods, typing or other modifier shortcuts", () => {
    for (const other of [
      { isComposing: true },
      { metaKey: false },
      { altKey: true },
      { ctrlKey: true },
      { key: "0", code: "Digit0", shiftKey: true },
    ]) {
      expect(zoomStep({ ...command, ...other })).toBeNull();
    }
  });
  it("keeps Ctrl+Cmd+F for native full screen, and Cmd+F and Ctrl+F for find", () => {
    const find = { ...command, key: "f", code: "KeyF" };
    expect(isPageFindKey(find as KeyboardEvent)).toBe(true);
    expect(
      isPageFindKey({
        ...find,
        metaKey: false,
        ctrlKey: true,
      } as KeyboardEvent),
    ).toBe(true);
    expect(isPageFindKey({ ...find, ctrlKey: true } as KeyboardEvent)).toBe(
      false,
    );
  });
});
