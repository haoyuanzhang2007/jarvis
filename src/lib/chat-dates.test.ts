import { describe, it, expect } from "vitest";
import { chatDate } from "./chat-dates";

describe("conversation menu dates", () => {
  const now = new Date(2026, 2, 12, 1, 15);
  it("distinguishes calendar days even when a chat was only two hours ago", () => {
    expect(chatDate(new Date(+now - 2 * 3600000),now,"en")).toEqual({group:"Yesterday",time:"2h"});
    expect(chatDate(new Date(+now - 60000),now,"zh-CN")).toEqual({group:"Today",time:"1分钟"});
    expect(chatDate(new Date(+now + 5000),now,"en")).toEqual({group:"Today",time:"Now"});
  });
  it("labels old dates with the year and tolerates missing dates", () => {
    expect(chatDate(new Date(2025, 9, 3),now,"en").time).toContain("2025");
    expect(chatDate("bad",now,"en")).toEqual({group:"Recent",time:""});
    expect(chatDate(undefined,now,"en").time).toBe("");
  });
});
