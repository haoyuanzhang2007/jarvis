import { afterEach, describe, expect, it, vi } from "vitest";
import { observePageDeparture } from "./page-departure";
import { discussionReader } from "./discussion-updates";
import {
  notifyDiscussion,
  subscribeToReplies,
  watchDiscussions,
} from "./discussion-updates";

const channels = new Set<Channel>();
class Channel {
  onmessage?: (message: { data: unknown }) => void;
  constructor() {
    channels.add(this);
  }
  close() {
    channels.delete(this);
  }
  postMessage(data: unknown) {
    for (const peer of channels) if (peer !== this) peer.onmessage?.({ data });
  }
}
const unsubscribe: Array<() => void> = [];
afterEach(() => {
  unsubscribe.splice(0).forEach((fn) => fn());
  channels.clear();
  vi.unstubAllGlobals();
});

describe("Discussion updates between windows", () => {
  it("updates another window once and leaves the sender's server response alone", () => {
    vi.stubGlobal("BroadcastChannel", Channel);
    const remote = new Channel();
    remote.onmessage = vi.fn();
    const main = vi.fn(),
      cell = vi.fn(),
      other = vi.fn();
    unsubscribe.push(
      subscribeToReplies("p", main),
      subscribeToReplies("p", cell),
      subscribeToReplies("q", other),
    );
    expect(channels.size).toBe(2);
    notifyDiscussion("p", false);
    expect(remote.onmessage).toHaveBeenCalledExactlyOnceWith({ data: "p" });
    expect(main).not.toHaveBeenCalled();
    expect(cell).not.toHaveBeenCalled();
    remote.postMessage("p");
    remote.postMessage({ pageId: "p" });
    expect(main).toHaveBeenCalledTimes(1);
    expect(cell).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    notifyDiscussion("p");
    expect(main).toHaveBeenCalledTimes(2);
    expect(cell).toHaveBeenCalledTimes(2);
    expect(remote.onmessage).toHaveBeenCalledTimes(2);
    unsubscribe.splice(0).forEach((fn) => fn());
    expect(channels.size).toBe(1);
    notifyDiscussion("p");
    expect(channels.size).toBe(1);
    expect(remote.onmessage).toHaveBeenCalledTimes(3);
  });
  it("lets one table update badges for loaded rows without a second window event", () => {
    vi.stubGlobal("BroadcastChannel", Channel);
    const peer = new Channel();
    const update = vi.fn();
    const refresh = vi.fn();
    unsubscribe.push(
      watchDiscussions(update),
      subscribeToReplies("row", refresh),
    );
    notifyDiscussion("row", false);
    expect(update).toHaveBeenCalledExactlyOnceWith("row", false, false);
    expect(refresh).not.toHaveBeenCalled();
    peer.postMessage("row");
    expect(update).toHaveBeenLastCalledWith("row", true, true);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(channels.size).toBe(2);
  });
  it("still delivers a completed AI turn in a restricted webview", () => {
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        constructor() {
          throw Error("unavailable");
        }
      },
    );
    const local = vi.fn();
    unsubscribe.push(subscribeToReplies("p", local));
    notifyDiscussion("p");
    expect(local).toHaveBeenCalledTimes(1);
  });
});

describe("serialized discussion refresh", () => {
  function watchPage() {
    vi.stubGlobal("window", new EventTarget());
    unsubscribe.push(observePageDeparture());
    return (event: string) => window.dispatchEvent(new Event(event));
  }
  it("never refreshes the old route for an interrupted read and retries once on return", async () => {
    const emit = watchPage();
    const interrupted = Promise.withResolvers<string>();
    const read = vi.fn().mockReturnValueOnce(interrupted.promise).mockResolvedValue("current");
    const receive = vi.fn();
    const fallback = vi.fn();
    const reader = discussionReader(read, receive, fallback);
    reader.request();
    emit("beforeunload");
    interrupted.reject(new Error("cancelled"));
    await Promise.resolve();
    reader.request();
    reader.request();
    expect(read).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
    emit("focus");
    emit("pageshow");
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);
    expect(receive).toHaveBeenCalledExactlyOnceWith("current");
  });
  it("holds an in-flight burst while hidden, even if the stale result was successful", async () => {
    const emit = watchPage();
    const read = vi.fn().mockResolvedValueOnce("old").mockResolvedValue("new");
    const receive = vi.fn();
    const reader = discussionReader(read, receive, vi.fn());
    reader.request();
    reader.request();
    emit("pagehide");
    await Promise.resolve();
    expect(read).toHaveBeenCalledOnce();
    expect(receive).not.toHaveBeenCalled();
    emit("pageshow");
    await Promise.resolve();
    expect(receive).toHaveBeenCalledExactlyOnceWith("new");
  });
  it.each(["close", "supersede"] as const)("discards deferred work on %s", action => {
    const emit = watchPage();
    const read = vi.fn();
    const reader = discussionReader(read, vi.fn(), vi.fn());
    emit("beforeunload");
    reader.request();
    reader[action]();
    emit("keydown");
    expect(read).not.toHaveBeenCalled();
  });

  it("coalesces an in-flight burst and keeps the last commit", async () => {
    let release!: (value: number) => void;
    const read = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          release = resolve;
        }),
    );
    const receive = vi.fn();
    const reload = discussionReader(read, receive, vi.fn());
    reload.request();
    reload.request();
    reload.request();
    expect(read).toHaveBeenCalledTimes(1);
    release(1);
    await Promise.resolve();
    expect(receive).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(2);
    release(3);
    await Promise.resolve();
    expect(receive).toHaveBeenCalledExactlyOnceWith(3);
  });
  it("does not overwrite a later local save or a different page on completion", async () => {
    const saved = vi.fn();
    const stale = vi.fn();
    const reader = discussionReader(() => Promise.resolve("old"), saved, stale);
    reader.request();
    reader.supersede();
    await Promise.resolve();
    expect(saved).not.toHaveBeenCalled();
    reader.request();
    reader.close();
    await Promise.resolve();
    expect(saved).not.toHaveBeenCalled();
    expect(stale).not.toHaveBeenCalled();
  });
  it("recovers from a failed read and keeps subsequent updates", async () => {
    const receive = vi.fn();
    const failed = vi.fn();
    const read = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce("ready");
    const reader = discussionReader(read, receive, failed);
    reader.request();
    await Promise.resolve();
    reader.request();
    await Promise.resolve();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledWith("ready");
  });
});
