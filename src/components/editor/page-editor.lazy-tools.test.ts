import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/components/editor/page-editor.tsx", "utf8");

describe("editor tool boundaries", () => {
  it("does not statically import the optional tool modules", () => {
    for (const moduleName of [
      "bubble-toolbar",
      "slash-menu",
      "mention-menu",
      "equation-editor",
      "history-controls",
      "suggestions-controls",
    ]) {
      expect(source).not.toMatch(
        new RegExp(`import\\s*\\{[^}]*\\}\\s*from\\s*"@/components/editor/${moduleName}"`),
      );
    }
  });

  it("loads editor tools only when their client surface is mounted", () => {
    expect(source).toMatch(/const SlashMenu = lazyClient\(/);
    expect(source).toMatch(/const MentionMenu = lazyClient\(/);
    expect(source).toMatch(/import\("@\/components\/editor\/bubble-toolbar"\)/);
    expect(source).toMatch(/import\("@\/components\/editor\/slash-menu"\)/);
    expect(source).toMatch(/import\("@\/components\/editor\/equation-editor"\)/);
  });
});
