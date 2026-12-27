import { describe, expect, it } from "vitest";
import { clampContextBudget, fitConversation } from "./conversation-history";

describe("chat history in the composer and the prompt", () => {
  const turns = [
    { id: "a", role: "assistant", body: "First reply" },
    { id: "b", role: "user", body: "Follow-up" },
  ];
  it("keeps the newest turns and presents them in chronological order", () => {
    expect(fitConversation(turns, 1024).kept.map(row => row.text)).toEqual(["Assistant: First reply", "User: Follow-up"]);
    expect(fitConversation(turns, 4).kept.map(row => row.id)).toEqual(["b"]);
    expect(fitConversation(turns, 0).kept).toHaveLength(0);
  });
  it("bounds the request independently of the browser preference", () => {
    expect(clampContextBudget("800")).toBe(1024);
    expect(clampContextBudget(NaN)).toBe(1024);
    expect(clampContextBudget(3.75)).toBe(3);
    expect(clampContextBudget(-5)).toBe(0);
    expect(clampContextBudget(1e10)).toBe(8192);
  });
});

