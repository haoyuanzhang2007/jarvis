import { describe, expect, it } from "vitest";
import { htmlCreationPrompt, htmlPresets, htmlUpload } from "./html-creation";
import { MAX_SOURCE, parseVisual } from "./spec";

describe("HTML block setup", () => {
  it("keeps uploaded source separate from its title and empty state", async () => {
    const source = "<em>hello</em>\n<input type=range>";
    const visual = await htmlUpload(
      new File([source], "Example.v1.HTM"),
      false,
    );
    expect(visual).toMatchObject({
      kind: "html",
      source,
      title: "Example.v1",
      state: null,
    });
    expect(parseVisual(visual)).toEqual(visual);
  });
  it.each([
    ["note.html", "  "],
    ["note.txt", "hi"],
    ["binary.htm", "ok\0"],
    ["huge.html", "a".repeat(MAX_SOURCE + 1)],
  ])("rejects %s without truncation", async (name, value) => {
    await expect(htmlUpload(new File([value], name), true)).rejects.toThrow();
  });
  it.each([false, true])(
    "scopes all six templates and the custom idea to this block (zh=%s)",
    (zh) => {
      for (const preset of [...htmlPresets, undefined]) {
        const prompt = htmlCreationPrompt(zh, "x-axis", preset);
        if (preset) expect(prompt).toContain(preset[zh ? 2 : 3]);
        expect(prompt).toContain("x-axis");
        expect(prompt).toContain("edit_selection");
        expect(prompt).toContain("html-live");
      }
    },
  );
});
