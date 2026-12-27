import { describe, expect, it } from "vitest";
import { nextSlashItem, slashTrigger } from "./slash-trigger";

describe("editor slash command range", () => {
  it.each([
    ["Hello/turn", "turn", 5],
    ["目录／转换为 标题1", "转换为 标题1", 8],
    ["title/blue", "blue", 5],
    ["标题／红色背景", "红色背景", 5],
    ["/", "", 1],
    ["/heading 2", "heading 2", 10],
    ["示例 ／图片", "图片", 3],
    ["\n/表格", "表格", 3],
    ["📝 /todo", "todo", 5],
  ] as const)("targets the command only in %s", (input, query, length) => {
    expect(slashTrigger(input)).toEqual({ query, length });
  });
  it.each([
    "https://example.com/turn",
    "./blue",
    "/usr/local/turn",
    "folder/file",
    "https://test/blue",
    "a/turnip",
    "12/31",
    "https://example.com/",
    "./readme",
    "/a/b",
    "/ ",
    "//",
    "3 / 4",
    "/a\nb",
    "/a\uFFFC",
    "/" + "b".repeat(65),
  ])("leaves literal %s alone", (input) => {
    expect(slashTrigger(input)).toBeNull();
  });
  it("wraps, jumps and does not consume unhandled keys", () => {
    expect(nextSlashItem("ArrowUp", 0, 3)).toBe(2);
    expect(nextSlashItem("ArrowDown", 2, 3)).toBe(0);
    expect(nextSlashItem("PageDown", 0, 4)).toBe(3);
    expect(nextSlashItem("PageUp", 5, 10)).toBe(0);
    expect(nextSlashItem("Home", 5, 0)).toBeNull();
    expect(nextSlashItem(" ", 5, 7)).toBeNull();
  });
});
