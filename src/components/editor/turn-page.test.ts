import { afterEach, expect, it, vi } from "vitest";
import { refreshAfterLineChange } from "./turn-page";

vi.mock("@/server/actions/line-page", () => ({ lineToPageAction: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
});

it("refreshes the latest tree after a burst of subpage edits, undo and redo", () => {
  vi.useFakeTimers();
  const refresh = vi.fn(),
    last = vi.fn();
  for (let i = 0; i < 3; i++) {
    refreshAfterLineChange(refresh);
    vi.advanceTimersByTime(120);
  }
  refreshAfterLineChange(last);
  vi.advanceTimersByTime(181);
  expect(refresh).not.toHaveBeenCalled();
  expect(last).toHaveBeenCalledOnce();
  refreshAfterLineChange(last);
  vi.advanceTimersByTime(181);
  expect(last).toHaveBeenCalledTimes(2);
});
