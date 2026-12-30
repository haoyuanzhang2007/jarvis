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

  it("keeps each tool in its own deferred import with editor recovery", () => {
    const tools = [
      ["BubbleToolbar", "bubble-toolbar"],
      ["SlashMenu", "slash-menu"],
      ["MentionMenu", "mention-menu"],
      ["EquationEditor", "equation-editor"],
      ["HistoryControls", "history-controls"],
      ["SuggestionsControls", "suggestions-controls"],
    ];
    const compact = source.replace(/\s+/g, "");
    for (const [component, file] of tools) {
      expect(compact).toContain(
        `const${component}=editorTool(()=>import("@/components/editor/${file}").then(mod=>mod.${component})`,
      );
    }
  });
});
