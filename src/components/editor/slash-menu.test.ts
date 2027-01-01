import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SLASH_FOOTER_HINTS,
  SLASH_COMMANDS,
  matchingCommands,
  previewSlashQuery,
  SLASH_GROUP_ORDER,
  SlashMenuSurface,
  buildSlashRows,
  highlightSegments,
  type SlashMenuItem,
  type SlashRow,
  type SlashRowEntry,
} from "./slash-menu";

/**
 * ds05 — slash menu. The ranking policy lives in `@/lib/slash-commands`; this
 * file pins the two pure mappings the menu adds on top of it (section grouping
 * with a "Recently used" slot, and fuzzy label highlighting) and statically
 * renders the chrome at zero and many results.
 */

/* -------------------------------------------------------------------------- */
/* Grouping                                                                    */
/* -------------------------------------------------------------------------- */

describe("buildSlashRows", () => {
  const entries: SlashRowEntry[] = [
    { id: "Text", group: "basic" },
    { id: "Image", group: "media" },
    { id: "Linked database", group: "database" },
    { id: "Equation", group: "advanced" },
    { id: "Heading 1", group: "basic" },
  ];

  const ids = (rows: SlashRow[]) =>
    rows.filter((row): row is Extract<SlashRow, { kind: "item" }> => row.kind === "item").map((row) => row.id);
  const headers = (rows: SlashRow[]) =>
    rows.filter((row): row is Extract<SlashRow, { kind: "header" }> => row.kind === "header").map((row) => row.group);

  it("buckets into the canonical section order", () => {
    const rows = buildSlashRows(entries);
    expect(headers(rows)).toEqual(["basic", "media", "database", "advanced"]);
    // Item order inside a section follows the ranked input.
    expect(ids(rows).slice(0, 2)).toEqual(["Text", "Heading 1"]);
  });

  it("prepends a Recently used section when there are no matches", () => {
    const rows = buildSlashRows(entries, { recentIds: ["Equation", "Image"] });
    expect(headers(rows)[0]).toBe("recent");
    expect(ids(rows).slice(0, 2)).toEqual(["Equation", "Image"]);
    // A recent row is never duplicated in its own section.
    expect(ids(rows).filter((id) => id === "Equation")).toHaveLength(1);
    expect(headers(rows)).not.toContain("advanced");
  });

  it("drops the Recently used section while searching", () => {
    const rows = buildSlashRows(entries, { query: "eq", recentIds: ["Image"] });
    expect(headers(rows)).not.toContain("recent");
    expect(ids(rows)).toContain("Equation");
  });

  it("honours the recent cap and ignores ids no longer present", () => {
    const rows = buildSlashRows(entries, {
      recentIds: ["Gone", "Equation", "Image", "Text"],
      recentLimit: 2,
    });
    expect(ids(rows).slice(0, 2)).toEqual(["Equation", "Image"]);
    expect(headers(rows).filter((group) => group === "recent")).toHaveLength(1);
  });

  it("assigns a flat, monotonic index across sections", () => {
    const rows = buildSlashRows(entries, { recentIds: ["Image"] });
    const indexes = rows
      .filter((row): row is Extract<SlashRow, { kind: "item" }> => row.kind === "item")
      .map((row) => row.index);
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
    expect(indexes).toEqual(indexes.map((_, i) => i));
  });
});

/* -------------------------------------------------------------------------- */
/* Fuzzy highlight                                                             */
/* -------------------------------------------------------------------------- */

describe("highlightSegments", () => {
  it("flags a fuzzy subsequence", () => {
    expect(highlightSegments("Heading 1", "hd1")).toEqual([
      { text: "H", match: true },
      { text: "ea", match: false },
      { text: "d", match: true },
      { text: "ing ", match: false },
      { text: "1", match: true },
    ]);
  });

  it("ignores a leading slash and casing", () => {
    expect(highlightSegments("Quote", "/QT")).toEqual([
      { text: "Q", match: true },
      { text: "uo", match: false },
      { text: "t", match: true },
      { text: "e", match: false },
    ]);
  });

  it("leaves the text plain when the query is not a subsequence", () => {
    expect(highlightSegments("Quote", "zzz")).toEqual([{ text: "Quote", match: false }]);
  });

  it("handles the empty cases", () => {
    expect(highlightSegments("", "a")).toEqual([]);
    expect(highlightSegments("Text", "")).toEqual([{ text: "Text", match: false }]);
    expect(highlightSegments("Text", "   ")).toEqual([{ text: "Text", match: false }]);
  });
});

/* -------------------------------------------------------------------------- */
/* Static render                                                               */
/* -------------------------------------------------------------------------- */

const DEFS: SlashRowEntry[] = [
  { id: "Text", group: "basic" },
  { id: "Heading 1", group: "basic" },
  { id: "Image", group: "media" },
  { id: "Linked database", group: "database" },
  { id: "Equation", group: "advanced" },
];

const itemById = new Map<string, SlashMenuItem>(
  DEFS.map((def) => [
    def.id,
    {
      label: def.id,
      hint: `${def.id} hint`,
      icon: createElement("span", null, "•"),
      ...(def.id === "Heading 1" ? { shortcut: "⌘ ⌥ 1" } : {}),
    },
  ]),
);

const renderMenu = (rows: SlashRow[], query = "", locale = "en"): string =>
  renderToStaticMarkup(
    createElement(SlashMenuSurface, {
      rows,
      itemById,
      active: 0,
      query,
      locale,
      style: { left: 12, top: 24 },
    }),
  );

describe("SlashMenuSurface", () => {
  it("renders grouped commands in a scrollable list", () => {
    const html = renderMenu(buildSlashRows(DEFS), "he");
    expect(html).toContain('data-testid="slash-menu"');
    expect(html).toContain('role="listbox"');
    expect(html).toContain('role="option"');
    const selected = html.match(/aria-activedescendant="([^"]+)"/)?.[1];
    expect(selected).toBeTruthy();
    expect(html.split('id="' + selected + '"')[1]?.split(">")[0]).toContain('aria-selected="true"');
    // Tokens: raised surface, the rise entrance, Z.popover, thin scrollbars.
    expect(html).toContain("surface-raised");
    expect(html).toContain("animate-rise");
    expect(html).toContain("z-index:50");
    expect(html).toContain("scrollbar-thin");
    expect(html).toContain('data-slash-group="basic"');
    // Desktop section headings scroll with the commands.
    expect(html).toContain(">Basic blocks<");
    expect(html).toContain(">Media<");
    expect(html).toContain(">Database<");
    expect(html).toContain(">Advanced blocks<");
    // The active row is a neutral surface, the others transparent.
    expect(html).toContain("bg-surface-2");
    expect(html).toContain('aria-selected="true"');
    // Fuzzy highlight on "he" inside "Heading 1".
    expect(html).toMatch(/<mark[^>]*>He<\/mark>/);
    // Right-aligned shortcut keycaps.
    expect(html).toContain("⌘");
    expect(html).toContain("⌥");
    // Footer key hints.
    expect(html).toContain(SLASH_FOOTER_HINTS.navigate);
    expect(html).toContain(SLASH_FOOTER_HINTS.select);
    expect(html).toContain(SLASH_FOOTER_HINTS.dismiss);
  });

  it("uses Chinese labels, groups, match highlights, and keyboard hints without changing ids", () => {
    const html = renderMenu(buildSlashRows(DEFS), "一级", "zh");
    expect(html).toContain("基础内容块");
    expect(html).toMatch(/<mark[^>]*>一级<\/mark><span>标题<\/span>/);
    expect(html).toContain(">导航<");
    expect(html).toContain(">关闭<");
    expect(renderMenu([], "找不到", "zh")).toContain("与「找不到」匹配的命令");
  });

  it("keeps a distant keyboard choice mounted without painting every command", () => {
    const defs = Array.from({ length: 150 }, (_, i) => ({
      id: "Choice " + i, group: i < 100 ? "basic" : "media",
    }));
    const html = renderToStaticMarkup(createElement(SlashMenuSurface, {
      rows: buildSlashRows(defs),
      itemById: new Map(defs.map(({ id }) => [id, { label: id, hint: id, icon: null }])),
      active: 149,
      keyboard: true,
    }));
    expect(html).toContain('data-command="Choice 0"');
    expect(html).not.toContain('data-command="Choice 78"');
    expect(html.match(/role="option"/g)!.length).toBeLessThan(40);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toMatch(/data-command="Choice 149"[^>]+aria-selected="true"[^>]+aria-setsize="50" aria-posinset="50"/);
  });

  it("renders a real empty state when nothing matches", () => {
    const html = renderMenu([], "zzz");
    expect(html).toContain('data-testid="slash-menu"');
    expect(html).toContain('data-empty-state="compact"');
    expect(html).toContain("No results");
    expect(html).toContain("No command matches");
    expect(html).not.toContain('role="option"');
  });

  it("exposes the section order contract", () => {
    expect(SLASH_GROUP_ORDER).toEqual(["recent", "basic", "media", "database", "advanced", "ai", "inline", "embeds", "colors"]);
  });
});

describe("command catalogue", () => {
  it("filters an active composition locally without treating syllable marks as query characters", () => {
    expect(previewSlashQuery("ca", "ll'ou’t")).toBe("callout");
    expect(previewSlashQuery("", "shu’qian")).toBe("shuqian");
    expect(previewSlashQuery("turn ", "二级标题")).toBe("turn 二级标题");
    expect(previewSlashQuery("颜色", "")).toBe("颜色");
    expect(matchingCommands(previewSlashQuery("", "ta'ble"), [])[0].id).toBe("Table");
  });
  it("reserves short AI queries for writing commands even after a recent diagram", () => {
    const commands = matchingCommands("ai", ["Mermaid diagram", "Breadcrumb"]);
    expect(commands.length).toBeGreaterThan(3);
    expect(commands.every(command => command.group === "ai")).toBe(true);
    expect(SLASH_COMMANDS.some(command => /diagram diagram/i.test(command.title))).toBe(false);
  });

  it("scopes turn and color menus without promoting recent destructive actions",()=>{
    for(const query of ["turn", "turn into", "转换为"]){
      const commands=matchingCommands(query,["Delete","Database","AI chat"]);
      expect(commands[0].id).toBe("Text");
      expect(commands.some(item=>item.id==="Delete"||item.id==="Database")).toBe(false);
      expect(commands.some(item=>item.id==="Toggle heading 3")).toBe(true);
      expect(buildSlashRows(commands,{query})[0]).toEqual({kind:"header",group:"turn"});
    }
    const colors=matchingCommands("color",["Delete","Duplicate"]);
    expect(colors.every(item=>item.group==="colors")).toBe(true);
    expect(colors.length).toBe(20);
  });
  it("keeps a unique action per stable id", () => {
    expect(new Set(SLASH_COMMANDS.map(({ id }) => id)).size).toBe(SLASH_COMMANDS.length);
  });

  it("keeps the short menu order even after a recent database or outline", () => {
    const names = (query: string) => matchingCommands(query, ["Calendar", "Tabs", "Table of contents"]).map(x => x.id);
    expect(names("cal").slice(0, 2)).toEqual(["Callout", "Calendar view"]);
    expect(names("tab").slice(0, 4)).toEqual(["Table", "Table view", "Tabs", "Table of contents"]);
    expect(names("turn tab")).not.toContain("Table view");
    expect(names("colors cal")).not.toContain("Calendar");
    expect(names(previewSlashQuery("", "shu'qian"))[0]).toBe("Bookmark");
  });

  it.each([
    ["5 columns", "Columns · 5"], ["五栏", "Columns · 5"], ["5col", "Columns · 5"],
    ["toggle list","Toggle"],["折叠列表","Toggle"],["block equation","Equation"],["date or reminder","Date"],
    ["web bookmark","Bookmark"],["linked view of data source","Linked database"],
    ["th1","Toggle heading 1"],["toggle heading 3","Toggle heading 3"],["二级折叠标题","Toggle heading 2"],
    ["turn into h1","Heading 1"],["转换为 标题2","Heading 2"],["color Blue","Blue"],["颜色 红色背景","Red background"],
    ["reminder","Date"],["div","Divider"],["num","Numbered list"],["book","Bookmark"],["bread","Breadcrumb"],
    ["dashboard","Dashboard view"],["仪表盘","Dashboard view"],["自定义","Custom view"],["custom","Custom view"],["c","Callout"],
    ["map", "Map view"], ["地图", "Map view"], ["地图块", "Map"], ["经纬度", "Map"], ["坐标", "Map"], ["board", "Board view"], ["表单", "Form view"],
    ["table view", "Table view"], ["gallery", "Gallery view"], ["日历", "Calendar view"],
    ["两栏", "Columns · 2"], ["一级标题", "Heading 1"], ["待办", "To-do list"],
    ["蓝色背景", "Blue background"], ["表情符号", "Emoji"], ["三级标题", "Heading 3"],
    ["####", "Heading 4"], ["h4","Heading 4"], ["html","HTML"],
    ["四级标题", "Heading 4"], ["标题四", "Heading 4"], ["biaoti4", "Heading 4"],
    ["cal", "Callout"], ["calendar", "Calendar view"], ["tab", "Table"], ["tabs", "Tabs"],
    ["shuqian", "Bookmark"], ["biaoge", "Table"], ["zhedie", "Toggle"], ["daiban", "To-do list"],
    ["daima", "Code"], ["提示框", "Callout"], ["标注", "Callout"], ["fengexian", "Divider"],
    ["h1", "Heading 1"], ["todo", "To-do list"], ["图片", "Image"],
    ["页面", "Page"], ["日期", "Date"], ["db", "Database"],
    ["ai", "Ask AI"], ["link", "Link to page"], ["公式", "Equation"],
    ["table", "Table"], ["音频", "Audio"], ["翻译", "Translate"],
    ["#", "Heading 1"], ["##", "Heading 2"], ["###", "Heading 3"], ["plain", "Text"],
    ["表情", "Emoji"], ["equation", "Equation"], ["latex", "Equation"],
    ["duplicate", "Duplicate"], ["删除", "Delete"], ["复制", "Duplicate"],
  ])("offers the expected first action for /%s across groups", (query, action) => {
    const results = matchingCommands(query, ["Table of contents", "AI chat", "Linked database"]);
    const first = buildSlashRows(results, { query })[1];
    expect(first).toEqual({ kind: "item", id: action, index: 0 });
  });
});
