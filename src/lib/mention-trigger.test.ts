import { describe, expect, it } from "vitest";
import { mentionTrigger, previewMentionQuery, suggestedDates } from "./mention-trigger";

describe("inline link commands", () => {
  it("only normalizes the marked portion of a live mention", () => {
    expect(previewMentionQuery("", "ming'tian")).toBe("明天");
    expect(previewMentionQuery("", " jin’tian")).toBe("今天");
    expect(previewMentionQuery("提醒我 ", "xia'zhou")).toBe("提醒我 下周");
    expect(previewMentionQuery("O'Brien ", "ni'ha")).toBe("O'Brien niha");
    expect(previewMentionQuery("今天", "")).toBe("今天");
    expect(mentionTrigger("@mingtian")?.query).toBe("mingtian");
  });
  it.each([
    ["🌲 [[Project brief", "[[", "Project brief", 15, "page"],
    ["正文【【资料", "[[", "资料", 4, "page"],
    ["hello +New page", "+", "New page", 9, "page"],
    ["＋计划", "+", "计划", 3, "page"],
    ["@page Design review", "@", "Design review", 19, "page"],
    ["@Person Uma", "@", "Uma", 11, "user"],
    ["＠明天", "@", "明天", 3, "any"],
    ["。＠日期 明天", "@", "明天", 6, "date"],
    ["@2027-01-01", "@", "2027-01-01", 11, "date"],
  ])("matches %s", (before, marker, query, length, kind) => {
    expect(mentionTrigger(before)).toEqual({ marker, query, length, kind });
  });
  it.each(["url@example.com", "abc+xyz", "1 + 2", "+5", "+ ", "[[text]]", "＠ a", "x@here", "[[a\nb", "+a\uFFFCb", "@@name"])
    ("leaves %s untouched", before => expect(mentionTrigger(before)).toBeNull());
  it("keeps the actual calendar day stable when crossing a year", () => {
    const day = (term: string) => suggestedDates(term, "2026-12-31", "en").map(item => item.id);
    expect(day("明天")).toEqual(["2027-01-01"]);
    expect(day("yesterday")).toEqual(["2026-12-30"]);
    expect(day("next Wednesday")).toEqual(["2027-01-06"]);
    expect(day("下周三")).toEqual(["2027-01-06"]);
    expect(day("2024-02-29")).toEqual(["2024-02-29"]);
    expect(day("2026-02-29")).toEqual([]);
    expect(day("今天")).toEqual(["2026-12-31"]);
  });
});
