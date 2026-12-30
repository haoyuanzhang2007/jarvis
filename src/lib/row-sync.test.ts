import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hasPendingRowWrites,
  notifyRowChanges,
  notifyViewChange,
  trackRowWrite,
  waitForRowWrites,
  watchRowChanges,
} from "./row-sync";

afterEach(() => vi.unstubAllGlobals());
describe("save before assistant read", () => {
  it("waits for all pending writes, including a second edit started in the meantime", async () => {
    const { promise: first, resolve: done } = Promise.withResolvers<{
      ok: true;
    }>();
    const { promise: last, resolve: done2 } = Promise.withResolvers<{
      ok: true;
    }>();
    expect(hasPendingRowWrites()).toBe(false);
    expect(trackRowWrite(first)).toBe(first);
    expect(hasPendingRowWrites()).toBe(true);
    const ready = vi.fn();
    const saved = waitForRowWrites().then(ready);
    trackRowWrite(last);
    done({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ready).not.toHaveBeenCalled();
    expect(hasPendingRowWrites()).toBe(true);
    done2({ ok: true });
    await saved;
    expect(ready).toHaveBeenCalledWith(true);
    expect(hasPendingRowWrites()).toBe(false);
    expect(await waitForRowWrites()).toBe(true);
  });
  it("declines a read racing a refused or interrupted write and clears settled writes", async () => {
    trackRowWrite(Promise.resolve({ error: "not editable" }));
    expect(await waitForRowWrites()).toBe(false);
    trackRowWrite(Promise.reject(new Error("offline")));
    expect(await waitForRowWrites()).toBe(false);
    expect(hasPendingRowWrites()).toBe(false);
    expect(await waitForRowWrites()).toBe(true);
  });
  it("notifies a local subscriber exactly once with no browser channel", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const callback = vi.fn();
    const off = watchRowChanges(callback);
    notifyRowChanges([]);
    notifyRowChanges(["a", "a", "b"], "d");
    off();
    notifyRowChanges(["other"]);
    expect(callback.mock.calls).toEqual([[["a", "b"], false, "d"]]);
  });
  it("routes a saved filter change only to subscribers of that view and sends no filter or record data", () => {
    const send = vi.fn(),
      other = vi.fn(),
      chart = vi.fn(),
      table = vi.fn();
    let receive: (e: { data: unknown }) => void;
    class Channel {
      postMessage = send;
      close = vi.fn();
      set onmessage(fn: typeof receive) {
        receive = fn;
      }
    }
    vi.stubGlobal("BroadcastChannel", Channel);
    const stop = [
      watchRowChanges(other, "other"),
      watchRowChanges(chart, "selected"),
      watchRowChanges(table),
    ];
    notifyViewChange("selected");
    expect(send.mock.calls).toEqual([[{ viewId: "selected" }]]);
    receive!({ data: { viewId: "selected" } });
    receive!({ data: { viewId: 42 } });
    receive!({ data: { viewId: "" } });
    expect(chart.mock.calls).toEqual([
      [[], false],
      [[], true],
    ]);
    expect(other).not.toHaveBeenCalled();
    expect(table).not.toHaveBeenCalled();
    stop.forEach((off) => off());
  });
  it("uses one receiver, sends only ids, skips malformed input and closes it on final unmount", () => {
    const send = vi.fn();
    const close = vi.fn();
    let receive: (e: { data: unknown }) => void;
    class Channel {
      postMessage = send;
      close = close;
      set onmessage(fn: typeof receive) {
        receive = fn;
      }
    }
    vi.stubGlobal("BroadcastChannel", Channel);
    const first = vi.fn(),
      second = vi.fn();
    const off = watchRowChanges(first);
    const end = watchRowChanges(second);
    notifyRowChanges(["row"]);
    expect(send).toHaveBeenCalledWith({ ids: ["row"], membership: undefined });
    off();
    expect(close).not.toHaveBeenCalled();
    receive!({ data: { ids: [{}, 7] } });
    receive!({ data: { ids: ["row2"], membership: "db" } });
    expect(first.mock.calls).toEqual([[["row"], false, undefined]]);
    expect(second.mock.calls).toEqual([
      [["row"], false, undefined],
      [["row2"], true, "db"],
    ]);
    end();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
