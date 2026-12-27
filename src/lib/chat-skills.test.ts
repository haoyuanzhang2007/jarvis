import { describe, it, expect } from "vitest";
import {
  slashSkillLine,
  chatSlashAt,
  chatCommands,
  replaceChatSlash,
} from "./chat-skills";
import type { AgentSkill } from "./agent-skills";

describe("skills at the chat caret", () => {
  it("handles IME commits, suffixes, pasted commands and dismissal", () => {
    const range = chatSlashAt("去做 ／校对 明天", 6, 6, "去做  明天", null);
    expect(range).toEqual({ from: 3, to: 6, query: "校对" });
    expect(replaceChatSlash("去做 ／校对 明天", range!, "手工")).toEqual({
      text: "去做 手工 明天",
      caret: 5,
    });
    expect(replaceChatSlash("去做 ／校对 明天", range!, "").text).toBe(
      "去做 明天",
    );
    expect(chatSlashAt("/pro", 4, 4, "/pr", null)).toBeNull();
    expect(
      chatSlashAt("/proof", 6, 6, "/pro", { from: 0, to: 4, query: "pro" })
        ?.query,
    ).toBe("proof");
    for (const text of [
      "2025/09",
      "https://abc",
      "files/name",
      "//",
      " / ",
      "/a/b",
      "@person/",
      "   ",
    ])
      expect(chatSlashAt(text, text.length, text.length, "", null)).toBeNull();
  });
  it("targets only the adjacent line and never offers a skill on an empty block", () => {
    expect(slashSkillLine("", "")).toBeNull();
    expect(slashSkillLine("previous\n ", "\nnext")).toBeNull();
    expect(slashSkillLine("😸 hello ", "")).toEqual({ from: 0, to: 8, cut: 1 });
    expect(slashSkillLine("A\n  两朵 ", "小花\nB")).toEqual({
      from: 4,
      to: 9,
      cut: 0,
    });
    expect(slashSkillLine("", "\uFFFC")).toBeNull();
  });
  it("gives enabled page skills priority and matches both languages", () => {
    const skill: AgentSkill = {
      title: "Daily update",
      pageId: "a",
      files: [],
      description: "standup",
      enabled: true,
      automatic: false,
      inEditor: false,
      icon: null,
      version: "",
    };
    expect(chatCommands([skill], [], "", false)[0]).toMatchObject({
      kind: "skill",
      label: skill.title,
    });
    expect(
      chatCommands([{ ...skill, enabled: false }], [], "daily", false),
    ).toHaveLength(0);
    expect(chatCommands([skill], [], "standup", true)[0].kind).toBe("skill");
    expect(chatCommands([], [], "润色", false)[0]).toMatchObject({
      id: "improve",
      body: "润色文字，保留原意和语气。",
    });
    expect(chatCommands([], [], "GRAMMAR", true)[0].label).toBe("校对");
  });
});
