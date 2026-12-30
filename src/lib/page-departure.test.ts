import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observePageDeparture, whenPageActive } from "./page-departure";

const emit = (name: string) => window.dispatchEvent(new Event(name));
let stop: () => void;
beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  stop = observePageDeparture();
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

describe("late document work", () => {
  it("runs immediately while active and only resumes mounted work on cancellation", () => {
    const read = vi.fn();
    const report = vi.fn();
    whenPageActive(read);
    expect(read).toHaveBeenCalledTimes(1);
    emit("beforeunload");
    const close = whenPageActive(read);
    whenPageActive(report);
    expect(report).not.toHaveBeenCalled();
    close?.();
    emit("keydown");
    emit("focus");
    emit("pageshow");
    expect(read).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledTimes(1);
  });
  it("doesn't issue requests from a hidden page until it is restored", () => {
    const read = vi.fn();
    emit("beforeunload");
    whenPageActive(read);
    emit("pagehide");
    whenPageActive(() => read("peek"));
    emit("pointerdown");
    emit("focus");
    expect(read).not.toHaveBeenCalled();
    emit("pageshow");
    expect(read.mock.calls).toEqual([[], ["peek"]]);
    whenPageActive(read);
    expect(read).toHaveBeenCalledTimes(3);
  });
  it("drops old callbacks when the root unmounts and observes the new document", () => {
    const read = vi.fn();
    emit("pagehide");
    whenPageActive(read);
    stop();
    stop = observePageDeparture();
    emit("pageshow");
    expect(read).not.toHaveBeenCalled();
    emit("beforeunload");
    whenPageActive(read);
    expect(read).not.toHaveBeenCalled();
    emit("pointerdown");
    expect(read).toHaveBeenCalledOnce();
  });
});
