import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inboxChanged, watchInboxBadge } from "./inbox-events";
import { observePageDeparture } from "./page-departure";

const fetchCount = vi.fn();
const badge = vi.fn();
let stop: () => void;
let detach: () => void;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("fetch", fetchCount);
  detach = observePageDeparture();
  stop = watchInboxBadge("field", badge);
});
afterEach(() => {
  stop();
  detach();
  vi.unstubAllGlobals();
});

describe("editor inbox badge", () => {
  it("uses an explicit count even when a read and a trailing notification are pending", async () => {
    const older = Promise.withResolvers<Response>();
    fetchCount.mockReturnValueOnce(older.promise);
    inboxChanged("elsewhere");
    inboxChanged("field", -1);
    expect(fetchCount).not.toHaveBeenCalled();
    inboxChanged("field");
    inboxChanged("field");
    inboxChanged("field", 0);
    older.resolve(Response.json({ count: 3 }));
    await tick();
    expect(fetchCount).toHaveBeenCalledTimes(1);
    expect(badge).toHaveBeenCalledExactlyOnceWith(0);
  });
  it("coalesces notifications on a departing page and reads only the active workspace", async () => {
    fetchCount.mockResolvedValueOnce(Response.json({ count: 12 }));
    window.dispatchEvent(new Event("beforeunload"));
    inboxChanged("field");
    inboxChanged("field");
    expect(fetchCount).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("focus"));
    await tick();
    expect(fetchCount).toHaveBeenCalledExactlyOnceWith("/api/inbox/count", expect.objectContaining({
      headers: { "x-latent-workspace": "field" }, cache: "no-store",
    }));
    expect(badge).toHaveBeenCalledExactlyOnceWith(12);
  });
  it("keeps the known count on failure and aborts outstanding work when switching workspaces", async () => {
    const later = Promise.withResolvers<Response>();
    fetchCount.mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ count: -1 }))
      .mockReturnValueOnce(later.promise);
    for (let i = 0; i < 4; i++) {
      inboxChanged("field");
      await tick();
    }
    stop();
    expect(fetchCount.mock.calls[3][1].signal.aborted).toBe(true);
    later.resolve(Response.json({ count: 99 }));
    await tick();
    expect(badge).not.toHaveBeenCalled();
  });
});
