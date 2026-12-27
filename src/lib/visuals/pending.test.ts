import { expect, it, vi } from "vitest";
import {
  forgetVisual,
  flushVisuals,
  hasPendingVisual,
  stageVisual,
} from "./pending";

it("merges pointer moves and flushes only the current editor before navigation or a tool", () => {
  const page = {},
    peek = {};
  const change = vi.fn(),
    other = vi.fn();
  stageVisual(page, change);
  stageVisual(page, change);
  stageVisual(peek, other);
  expect(hasPendingVisual(page)).toBe(true);
  flushVisuals(page);
  flushVisuals(page);
  expect(change).toHaveBeenCalledTimes(1);
  expect(hasPendingVisual(page)).toBe(false);
  expect(other).not.toHaveBeenCalled();
  expect(hasPendingVisual(peek)).toBe(true);
  forgetVisual(peek, other);
  flushVisuals(peek);
  expect(other).not.toHaveBeenCalled();
});
