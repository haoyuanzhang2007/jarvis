import { describe, expect, it, vi } from "vitest";
import { distinctInputChanges, isCompositionKey, keepOpenDuringComposition } from "./use-composed-input";

describe("native controls and editor popovers", () => {
  it("commits compositionend and its matching final input exactly once", () => {
    const commit = vi.fn();
    const change = distinctInputChanges("", commit);
    change("");
    change("美团");
    change("美团");
    expect(commit.mock.calls).toEqual([["美团"]]);
  });

  it("keeps distinct edits, backspacing and re-entering the same word", () => {
    const commit = vi.fn();
    const change = distinctInputChanges("前", commit);
    for (const value of ["前美团", "前美团", "前", "前", "前美团", "前美团好"]) change(value);
    expect(commit.mock.calls.flat()).toEqual(["前美团", "前", "前美团", "前美团好"]);
  });

  it("compares against the next controlled value after an external undo", () => {
    const commit = vi.fn();
    distinctInputChanges("标题", commit)("标题新");
    distinctInputChanges("标题新", commit)("标题新");
    distinctInputChanges("标题", commit)("标题新");
    expect(commit.mock.calls).toEqual([["标题新"], ["标题新"]]);
  });

  it.each([
    { keyCode: 13, isComposing: true },
    { keyCode: 27, isComposing: true },
    { keyCode: 229, isComposing: false },
  ])("leaves candidate keys to the IME %o", (key) => {
    const preventDefault = vi.fn();
    expect(isCompositionKey(key)).toBe(true);
    expect(keepOpenDuringComposition({ ...key, preventDefault })).toBe(true);
    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it.each([13, 27, 38, 40])("restores ordinary commands for key %i", (keyCode) => {
    const event = { keyCode, isComposing: false, preventDefault: vi.fn() };
    expect(isCompositionKey(event)).toBe(false);
    expect(keepOpenDuringComposition(event)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});
