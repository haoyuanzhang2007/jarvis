import { afterEach, expect, it, vi } from "vitest";
import { headingJumpEvent, trackHeadingJump } from "./heading-jump";

afterEach(() => vi.useRealTimers());

function outline() {
  let top = 360;
  const body = Object.assign(new EventTarget(), {
    contains: () => true,
    getBoundingClientRect: () => ({ top }),
  }) as unknown as HTMLElement;
  const root = Object.assign(new EventTarget(), {
    scrollTop: 100,
    getBoundingClientRect: () => ({ top: 20 }),
  }) as unknown as HTMLElement;
  const tracker = trackHeadingJump(body, root);
  function move(offset: number | null = 60) {
    body.dispatchEvent(new CustomEvent(headingJumpEvent, { detail: offset }));
    top = 103;
    root.dispatchEvent(new Event("scroll"));
  }
  return { root, tracker, move };
}

it("lets native motion finish before correcting the remaining heading offset once", () => {
  const { root, tracker, move } = outline();
  move();
  expect(tracker.active).toBe(true);
  expect(root.scrollTop).toBe(100);
  root.dispatchEvent(new Event("scrollend"));
  expect(root.scrollTop).toBe(123);
  expect(tracker.active).toBe(false);
  root.dispatchEvent(new Event("scrollend"));
  expect(root.scrollTop).toBe(123);
  move(null);
  expect(tracker.active).toBe(false);
  tracker.stop();
});

it.each(["wheel", "pointerdown", "touchstart", "keydown", "detach"])(
  "never takes the scroll position back after %s",
  (action) => {
    vi.useFakeTimers();
    const { root, tracker, move } = outline();
    move();
    if (action === "detach") tracker.stop();
    else root.dispatchEvent(new Event(action));
    root.dispatchEvent(new Event("scrollend"));
    vi.runAllTimers();
    expect(tracker.active).toBe(false);
    expect(root.scrollTop).toBe(100);
    tracker.stop();
  },
);

it("uses only the latest destination when an older WebKit omits scrollend", () => {
  vi.useFakeTimers();
  const { root, tracker, move } = outline();
  move();
  vi.advanceTimersByTime(100);
  move(50);
  vi.advanceTimersByTime(100);
  expect(root.scrollTop).toBe(100);
  vi.runAllTimers();
  expect(root.scrollTop).toBe(133);
  tracker.stop();
});
