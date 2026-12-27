import { describe, expect, it, vi, afterEach } from "vitest";
import type { CommentNode } from "../comment-panel";
import { repliesMuted, unreadMessages } from "./reading";

const basic = { body: "Note", author: { id: "a", name: "A", avatarUrl: null }, createdAt: "2026-12-26" };
function thread(id: string): CommentNode {
  return {
    ...basic, id, quote: null, blockId: "block", resolved: false, reactions: [],
    replies: [
      { ...basic, id: id + "-owner" },
      { ...basic, id: id + "-assistant", agent: {
        kind: "reply", name: "Jarvis", threadId: "chat", messageId: "message", requestId: "job",
      } },
    ],
  };
}
const items = [thread("first"), thread("second"), { ...thread("old"), resolved: true }];
const set = (...ids: string[]) => new Set(ids);

describe("discussion reading and thread notifications", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("only counts unread assistant replies in open discussions by default", () => {
    expect(unreadMessages(items, set("first-assistant"), set(), set())).toEqual(set("second-assistant"));
  });
  it("preserves an explicit unread marker when muted or already seen", () => {
    expect(unreadMessages(items, set("first"), set("first", "old"), set("first")))
      .toEqual(set("first", "second-assistant"));
  });
  it("limits mute to the chosen thread, page and viewer at the time of delivery", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: { getItem: (key: string) => storage.get(key) ?? null } });
    const muted = () => repliesMuted("u", "p", "first");
    expect(muted()).toBe(false);
    storage.set("latent:discussion:muted/u/p", JSON.stringify(["first"]));
    expect(muted()).toBe(true);
    expect(repliesMuted("u", "p", "second")).toBe(false);
    expect(repliesMuted("u", "other", "first")).toBe(false);
    expect(repliesMuted("other", "p", "first")).toBe(false);
    storage.set("latent:discussion:muted/u/p", "{");
    expect(muted()).toBe(false);
  });
});
