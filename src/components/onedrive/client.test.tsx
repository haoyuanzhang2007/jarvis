import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changed, currentDrive, startDriveClock } from "./client";

vi.mock("@/lib/live-pages", () => ({
  liveEditors: new Map(),
  flushLivePages: async () => true,
}));

describe("workspace sync while opening and closing notes", () => {
  let dispose: () => void;
  const send = vi.fn();
  const state = (value: object) => ({ ok: true, json: async () => value });
  const actions = () =>
    send.mock.calls.map(([, options]) => JSON.parse(options.body).action);
  const emit = (name: string) => window.dispatchEvent(new Event(name));
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "window",
      Object.assign(new EventTarget(), { setTimeout, clearTimeout }),
    );
    vi.stubGlobal(
      "document",
      Object.assign(new EventTarget(), { hidden: false }),
    );
    vi.stubGlobal("fetch", send.mockResolvedValue(state({ linked: false })));
    dispose = startDriveClock("qa", { refresh: vi.fn() });
  });
  afterEach(() => {
    dispose();
    send.mockReset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("does not let focus cancel the initial lookup or a scheduled retry", async () => {
    send.mockRejectedValueOnce(new Error("offline"));
    emit("focus");
    await vi.advanceTimersByTimeAsync(1400);
    emit("online");
    await vi.advanceTimersByTimeAsync(20000);
    expect(actions()).toEqual(["status", "status"]);
  });

  it("doesn't start a request after beforeunload and restores just once from cache", async () => {
    emit("beforeunload");
    emit("pagehide");
    emit("focus");
    await vi.advanceTimersByTimeAsync(20000);
    expect(actions()).toEqual([]);
    emit("pageshow");
    emit("pageshow");
    await vi.advanceTimersByTimeAsync(2000);
    expect(actions()).toEqual(["status"]);
  });

  it("recovers from cancelled navigation and detaches listeners on unmount", async () => {
    emit("beforeunload");
    emit("keydown");
    await vi.advanceTimersByTimeAsync(500);
    expect(actions()).toEqual(["status"]);
    emit("beforeunload");
    dispose();
    emit("pageshow");
    await vi.advanceTimersByTimeAsync(5000);
    expect(actions()).toEqual(["status"]);
  });

  it("resumes a linked workspace without issuing a second status request", async () => {
    send.mockResolvedValue(state({ linked: true }));
    await vi.advanceTimersByTimeAsync(1400);
    expect(currentDrive("qa")?.linked).toBe(true);
    emit("pagehide");
    await vi.advanceTimersByTimeAsync(30000);
    expect(actions()).toEqual(["status"]);
    emit("pageshow");
    await vi.advanceTimersByTimeAsync(500);
    expect(actions()).toEqual(["status", "run"]);
  });

  it("keeps a newer, explicitly paused state when an in-flight status finishes", async () => {
    const pending = Promise.withResolvers<ReturnType<typeof state>>();
    send.mockReturnValueOnce(pending.promise);
    await vi.advanceTimersByTimeAsync(1400);
    emit("pagehide");
    emit("pageshow");
    window.dispatchEvent(
      new CustomEvent(changed, {
        detail: { workspaceId: "qa", state: { linked: true, paused: true } },
      }),
    );
    pending.resolve(state({ linked: true }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(actions()).toEqual(["status"]);
    expect(currentDrive("qa")?.paused).toBe(true);
  });
});
