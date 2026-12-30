import { describe, expect, it } from "vitest";
import { matchingCommands } from "./slash-menu";
import {
  categories,
  shortcutGuide,
  filterGuide,
  slashGuide,
  type GuideSection,
} from "./shortcut-guide";

const rows = (list: GuideSection[]) =>
  list.flatMap((s) => s.groups.flatMap((g) => g.rows));
describe("Keyboard shortcuts guide", () => {
  it("documents selection-specific shortcuts in both languages", () => {
    const zh = shortcutGuide("zh-CN", true, true);
    expect(rows(filterGuide(zh, "向右填充"))[0]).toMatchObject({
      label: "选中多格后向右填充", keys: ["Cmd", "R"],
    });
    expect(rows(filterGuide(shortcutGuide("en", false, true), "Fill selected cells down"))[0].keys)
      .toEqual(["Ctrl", "D"]);
    expect(rows(filterGuide(shortcutGuide("en", false, false), "Fill selected cells"))).toHaveLength(0);
  });

  const guide = shortcutGuide("en", true, true);
  it("shows each category and uses macOS key names", () => {
    expect(guide.map((s) => s.id)).toEqual(categories);
    expect(rows(guide).every((r) => r.keys.every(Boolean))).toBe(true);
    expect(rows(guide)[0].keys).toEqual(["Cmd", "F"]);
    expect(
      rows(guide).find((row) => row.label === "Keyboard shortcuts")?.keys,
    ).toEqual(["Cmd", "Option", "/"]);
  });
  it("matches commands, localized names and modifiers, with no blank categories", () => {
    for (const query of ["Cmd+Shift+T", "⌘⇧T", "恢复标签", "Reopen"]) {
      const result = rows(filterGuide(guide, query));
      expect(
        result.find((row) => row.label === "Reopen closed tab"),
      ).toBeTruthy();
    }
    expect(rows(filterGuide(guide, "/latex"))[0].keys).toEqual(["/latex"]);
    expect(rows(filterGuide(guide, "+")).length).toBeLessThan(8);
    expect(filterGuide(guide, "unknown term")).toEqual([]);
  });
  it("hides insertions, AI, and the editor reference from guests", () => {
    const guest = shortcutGuide("en", false, false);
    expect(guest.map((g) => g.id)).toEqual(["popular", "desktop", "commands"]);
    expect(
      rows(guest).some((row) =>
        /AI chat|Replace|Bold|New page/i.test(row.label),
      ),
    ).toBe(false);
  });
  it("every slash entry resolves to the documented operation on Enter", () => {
    const bad = slashGuide.flatMap(([, commands]) =>
      commands.flatMap(([id, term]) => {
        const hit = matchingCommands(term, [])[0]?.id;
        return hit === id ? [] : [{ id, term, hit }];
      }),
    );
    expect(bad).toEqual([]);
  });
});
