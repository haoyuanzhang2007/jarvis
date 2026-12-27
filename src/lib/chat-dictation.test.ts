import { describe, it, expect } from "vitest";
import { dictatedText, insertDictation } from "./chat-dictation";

describe("on-device chat dictation", () => {
  it("keeps spoken text only and joins final punctuation and partial text", () => {
    expect(
      dictatedText([{ text: "比较" }, { text: "潮位 。" }], "解释原因"),
    ).toBe("比较潮位。解释原因");
    expect(
      dictatedText(
        [{ text: "Two" }, { text: "observations." }],
        "What changed?",
      ),
    ).toBe("Two observations. What changed?");
  });
  it("inserts at UTF-16 selection boundaries and leaves both sides of a draft intact", () => {
    expect(insertDictation("🌊 请检查这段", 6, 8, "表格")).toEqual({
      value: "🌊 请检查表格",
      caret: 8,
    });
    expect(insertDictation("See notes", 3, 3, "my")).toEqual({
      value: "See my notes",
      caret: 6,
    });
    expect(insertDictation("See notes", 4, 4, "my")).toEqual({
      value: "See my notes",
      caret: 6,
    });
    expect(insertDictation("The tide", 4, 8, "")).toEqual({
      value: "The tide",
      caret: 8,
    });
  });
});
