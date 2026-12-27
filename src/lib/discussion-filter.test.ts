import { describe, expect, it } from "vitest";
import { allDiscussions, matchesDiscussion, matchesReview } from "./discussion-filter";

const reply = { id: "b", author: { id: "me" }, agent: { kind: "reply" } };
const thread = { id: "a", author: { id: "me" }, replies: [reply], resolved: false };
const off = { ...allDiscussions, read: false };
const unread = new Set(["b"]);

describe("discussion pane filters", () => {
  it("classifies a whole conversation by unread replies, independently of resolved", () => {
    expect(matchesDiscussion(off, thread, "me", unread)).toBe(true);
    expect(matchesDiscussion(off, thread, "me", new Set())).toBe(false);
    expect(matchesDiscussion({ ...allDiscussions, unread: false }, thread, "me", unread)).toBe(false);
    expect(matchesDiscussion({ ...off, unread: false }, { ...thread, resolved: true }, "me", unread)).toBe(true);
    expect(matchesDiscussion({ ...off, resolved: false }, { ...thread, resolved: true }, "me", unread)).toBe(false);
  });
  it("separates owner messages from assistant replies and combines selected participants", () => {
    const external = { ...thread, author: { id: "else" } };
    const mine = { ...allDiscussions, mine: true };
    expect(matchesDiscussion(mine, external, "me", unread)).toBe(false);
    expect(matchesDiscussion({ ...mine, agent: true }, external, "me", unread)).toBe(true);
    expect(matchesDiscussion(mine, thread, "me", unread)).toBe(true);
    expect(matchesDiscussion({ ...allDiscussions, agent: true }, { ...thread, replies: [] }, "me", unread)).toBe(false);
  });
  it("allows a view of only pending suggestions", () => {
    const changes = { ...allDiscussions, comments: false };
    expect(matchesDiscussion(changes, thread, "me", unread)).toBe(false);
    expect(matchesReview(changes, true)).toBe(true);
    expect(matchesReview({ ...changes, read: false }, true)).toBe(false);
    expect(matchesReview({ ...changes, mine: true }, false)).toBe(false);
    expect(matchesReview({ ...changes, agent: true }, true)).toBe(false);
    expect(matchesReview({ ...changes, suggestions: false }, true)).toBe(false);
  });
});
