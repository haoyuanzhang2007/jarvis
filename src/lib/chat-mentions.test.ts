import { describe, expect, it } from "vitest";
import { chatMentionAt, chatPageIds, insertChatMention, storedChatPageIds } from "./chat-mentions";

describe("chat page and people references", () => {
  it("filters and caps the ids before use, preserving explicit order", () => {
    expect(chatPageIds(["a", 123, "b", null, "a", { id: "no" }, "..", "c", "d", "e", "f"]))
      .toEqual(["a", "b", "c", "d", "e"]);
    expect(storedChatPageIds({selectedPages:[{id:"p1"}, null, {id: "p2"}]})).toEqual(["p1", "p2"]);
    expect(chatPageIds("a")).toEqual([]);
    expect(storedChatPageIds(123)).toEqual([]);
  });
  it("opens for a fresh @ and allows spaces in the query", () => {
    const empty = chatMentionAt("See @", 5, 5, null);
    expect(empty).toEqual({ from: 4, to: 5, query: "" });
    expect(chatMentionAt("See @Design work", 16, 16, empty)?.query).toBe("Design work");
    expect(chatMentionAt("See @Design work ", 17, 17, null)).toBeNull();
    expect(chatMentionAt("看这里：＠", 5, 5, null)?.from).toBe(4);
    expect(chatMentionAt("hi@", 3, 3, null)).toBeNull();
    expect(chatMentionAt("a @b", 2, 3, null)).toBeNull();
  });
  it("keeps surrounding text and places the caret after the selected title", () => {
    const range = { from: 4, to: 6, query: "x" };
    expect(insertChatMention("See @x now", range, "test\nplan"))
      .toEqual({text:"See @test plan now", caret:14});
    expect(insertChatMention("See @x", range, "页面")).toEqual({text:"See @页面 ", caret:8});
  });
});
