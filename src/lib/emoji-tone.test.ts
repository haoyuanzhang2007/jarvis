import { describe,expect,it } from "vitest";
import { withEmojiTone } from "./emoji-tone";

describe("emoji skin tone", () => {
  it("inserts the modifier before a joiner and replaces the presentation selector", () => {
    expect(withEmojiTone("👩‍🎓", "🏽", true)).toBe("👩🏽‍🎓");
    expect(withEmojiTone("✍️", "🏿", true)).toBe("✍🏿");
  });
  it("leaves unsupported and previously saved variants intact", () => {
    expect(withEmojiTone("📗", "🏽", false)).toBe("📗");
    expect(withEmojiTone("👍🏻", "🏽", true)).toBe("👍🏻");
    expect(withEmojiTone("👋", "", true)).toBe("👋");
  });
});
