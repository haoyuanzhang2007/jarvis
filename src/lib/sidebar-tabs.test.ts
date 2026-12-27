import { describe, expect, it } from "vitest";
import {
  BUILT_IN_TABS,
  addSidebarRow,
  displayFor,
  moveSidebarItem,
  sidebarTabNumber,
  addSidebarTab,
  alignPresetTabs,
  allowedInSidebar,
  availableItems,
  blankSidebarTab,
  canAddSidebarItem,
  fromPreset,
  movePreset,
  moveSidebarRow,
  parseSidebarLayout,
  parseSidebarPresets,
  parseTab,
  pinKey,
  removeSidebarTab,
  reorderItems,
  replaceSidebarTab,
  resolveSidebar,
  setShortcut,
  toggleItem,
  visibleItems,
} from "./sidebar-tabs";

const tabs = BUILT_IN_TABS;
const base = resolveSidebar(null, tabs);
const project = blankSidebarTab("project", "Project board");
const pin = pinKey("board", "calendar");
const projectTab = setShortcut(project, pin, true);
const presets = [...tabs, { ...projectTab, primary: false }];

describe("per-member sidebar", () => {
  it("starts with three tabs, and imports the original home section choices once", () => {
    expect(base.tabs.map((t) => t.id)).toEqual(["home", "chat", "meetings"]);
    const previous = JSON.stringify({
      pages: false,
      homeLinks: true,
      favorites: false,
      recents: true,
    });
    expect(resolveSidebar(null, tabs, previous).tabs[0].items).toEqual([
      "homeLinks",
      "recents",
    ]);
    expect(resolveSidebar(base, tabs, previous)).toEqual(base);
  });
  it("turns sections on and off without losing their order in edit mode", () => {
    const home = fromPreset(tabs[0]);
    const reordered = reorderItems(home, "private", "favorites");
    expect(visibleItems(reordered)).toEqual([
      "private",
      "favorites",
      "teamspaces",
    ]);
    const hidden = toggleItem(reordered, "favorites");
    expect(visibleItems(hidden)).toEqual(["private", "teamspaces"]);
    expect(availableItems(hidden)).toEqual(availableItems(reordered));
    expect(toggleItem(hidden, "favorites")).toEqual(reordered);
    expect(parseTab(toggleItem(project, "newChat"))).not.toBeNull();
  });
  it("inserts shortcuts next to the visible shortcuts, before hidden rows", () => {
    const tab = toggleItem(toggleItem(project, "newPage"), "newChat");
    const next = setShortcut(tab, "page/doc", true);
    expect(next.items.slice(0, 3)).toEqual(["newPage", "newChat", "page/doc"]);
  });
  it("pins views by identity and unpins a hidden link without touching its page", () => {
    const next = toggleItem(projectTab, pin);
    expect(visibleItems(next)).toEqual([]);
    expect(visibleItems(setShortcut(next, pin, true))).toEqual([pin]);
    expect(setShortcut(next, pin, false)).toEqual(project);
    expect(setShortcut(projectTab, pin, true)).toEqual(projectTab);
    expect(allowedInSidebar(pin, true)).toBe(false);
    expect(allowedInSidebar("newChat", true)).toBe(false);
    expect(allowedInSidebar("page/doc", true)).toBe(true);
  });
  it("enforces three pinned views and 25 shortcuts including custom links", () => {
    const items = ["view/db/1", "view/db/2", "view/db/3"];
    const tab = { ...project, items };
    expect(canAddSidebarItem(tab, pin)).toBe(false);
    expect(parseTab({ ...tab, items: [...items, pin] })).toBeNull();
    const full = {
      ...project,
      items: Array.from({ length: 25 }, (_, i) => "page/p" + i),
    };
    expect(canAddSidebarItem(full, pin)).toBe(false);
    expect(toggleItem(full, "home")).toBe(full);
    expect(parseTab(toggleItem(full, "recents"))).toBeTruthy();
    expect(parseTab({ ...full, items: [...full.items, "newPage"] })).toBeNull();
    const reordered = reorderItems(full, "page/p1", "page/p2");
    expect(toggleItem(reordered, "newPage")).toBe(reordered);
    expect(parseTab(reordered)).toBeTruthy();
  });
  it("retains personally hidden defaults and applies new defaults only once", () => {
    const hidden = removeSidebarTab(base, "chat", tabs);
    const all = presets.map((p) => ({ ...p, primary: true }));
    const updated = resolveSidebar(hidden, all);
    expect(updated.tabs.map((t) => t.id)).toEqual([
      "home",
      "meetings",
      "project",
    ]);
    expect(resolveSidebar(updated, all)).toEqual(updated);
    expect(addSidebarTab(updated, fromPreset(tabs[1])).dismissed).toEqual([]);
    expect(addSidebarTab(updated, project)).toBe(updated);
  });
  it("places new defaults where they were dropped and preserves personal content", () => {
    const draft = movePreset(presets, "project", true, "chat", true);
    const order = (value: typeof base) => value.tabs.map(item => item.id);
    expect(order(resolveSidebar(base, draft))).toEqual(["home", "chat", "project", "meetings"]);
    const hidden = removeSidebarTab(base, "chat", tabs);
    const first = alignPresetTabs(hidden, tabs, draft);
    expect(order(first)).toEqual(["home", "project", "meetings"]);
    const edited = replaceSidebarTab(first, {...first.tabs[1],name:"Course"});
    const reordered = movePreset(draft, "meetings", true, "home");
    const applied = alignPresetTabs(edited, draft, reordered);
    expect(order(applied)).toEqual(["meetings", "home", "project"]);
    expect(applied.tabs[2].name).toBe("Course");
    expect(applied.dismissed).toContain("chat");
    expect(order(alignPresetTabs(first, draft, presets))).toEqual(["home","meetings"]);
    expect(alignPresetTabs(edited,draft,presets).tabs[1].name).toBe("Course");
    expect(alignPresetTabs(hidden, tabs, presets)).toBe(hidden);
  });
  it("protects the last tab and rejects a seventh", () => {
    let one = removeSidebarTab(base, "chat", tabs);
    one = removeSidebarTab(one, "home", tabs);
    expect(removeSidebarTab(one, "meetings", tabs)).toBe(one);
    let six = one;
    for (let i = 1; i <= 5; i++)
      six = addSidebarTab(six, { ...project, id: "tab" + i });
    expect(addSidebarTab(six, project)).toBe(six);
    expect(
      parseSidebarLayout({ ...six, tabs: [...six.tabs, project] }),
    ).toBeNull();
  });
  it("follows the changed preset until a member edits their own tab", () => {
    const added = addSidebarTab(base, projectTab);
    const changed = [...tabs, { ...project, primary: false, name: "Sales" }];
    expect(resolveSidebar(added, changed).tabs.at(-1)?.name).toBe("Sales");
    const edited = replaceSidebarTab(added, {
      ...projectTab,
      name: "My sales",
    });
    expect(resolveSidebar(edited, changed).tabs.at(-1)?.name).toBe("My sales");
    expect(resolveSidebar(edited, tabs).tabs.at(-1)?.items).toEqual([pin]);
  });
  it("rejects route injection, duplicates, invalid tabs or conflicting dismissals", () => {
    for (const entry of [
      "page/../../settings",
      "view/foo",
      "view/url?key/a",
      "javascript:alert(1)",
      "constructor",
      "page/id#url",
      4,
      null,
      {},
      undefined,
    ])
      expect(parseTab({ ...project, items: [entry] })).toBeNull();
    for (const malformed of [
      { name: " " },
      { name: "line\nbreak" },
      { icon: "url" },
      { id: "x#1" },
      { items: ["newPage", "newPage"] },
      { hidden: ["private"] },
    ])
      expect(parseTab({ ...project, ...malformed })).toBeNull();
    expect(parseSidebarLayout({ ...base, dismissed: ["home"] })).toBeNull();
    expect(parseSidebarLayout({ ...base, tabs: [] })).toBeNull();
    expect(
      parseSidebarLayout({ ...base, tabs: [project, project] }),
    ).toBeNull();
    expect(
      parseSidebarLayout({ ...base, tabs: [{ ...project, css: "ignored" }] }),
    ).toEqual({ tabs: [project], dismissed: [] });
  });
});
describe("workspace presets", () => {
  it("protects built-in contents, keeps one default and accepts copies", () => {
    expect(parseSidebarPresets(presets)).toEqual(presets);
    expect(parseSidebarPresets(tabs.slice(0, 2))).toBeNull();
    expect(
      parseSidebarPresets(presets.map((p) => ({ ...p, primary: false }))),
    ).toBeNull();
    expect(
      parseSidebarPresets([{ ...tabs[0], name: "Override" }, ...tabs.slice(1)]),
    ).toBeNull();
    expect(
      parseSidebarPresets([{ ...tabs[0], items: ["chats"] }, ...tabs.slice(1)]),
    ).toBeNull();
    expect(
      parseSidebarPresets([
        ...tabs,
        { ...tabs[0], id: "copy", name: "Copy", primary: false },
      ]),
    ).toHaveLength(4);
  });
  it("upgrades the old Home template without replacing a personal tab", () => {
    const old = { ...tabs[0], items: ["favorites", "teamspaces", "private"] };
    const parsed = parseSidebarPresets([old, ...tabs.slice(1)])!;
    expect(parsed[0].items).toEqual(["newPage", "newChat", "library", "agenda", "recents", ...old.items]);
    expect(resolveSidebar(base, parsed).tabs[0].items).toEqual(old.items);
    const expanded = { ...base, tabs: [fromPreset(parsed[0], false), ...base.tabs.slice(1)] };
    expect(resolveSidebar(expanded, parsed)).toEqual(expanded);
  });
  it("moves within a group, across groups or into an empty group", () => {
    const moved = movePreset(presets, "project", true, "home", true);
    expect(moved.map((p) => p.id)).toEqual([
      "home",
      "project",
      "chat",
      "meetings",
    ]);
    expect(moved.every((p) => p.primary)).toBe(true);
    expect(movePreset(moved, "project", false)).toEqual(presets);
    const one = tabs.map((p) => ({ ...p, primary: p.id === "home" }));
    expect(movePreset(one, "home", false)).toBe(one);
    expect(movePreset(one, "chat", false, "invalid")).toBe(one);
    expect(moveSidebarRow(tabs, 0, 2).map((p) => p.id)).toEqual([
      "chat",
      "meetings",
      "home",
    ]);
    expect(moveSidebarRow(tabs, -1, 0)).toBe(tabs);
  });
});

describe("desktop sidebar controls", () => {
  it("moves a group with its own limit, never dropping it at a duplicate destination", () => {
    const source = addSidebarRow(project, "private");
    const layout = {
      tabs: [
        {
          ...source,
          sections: {
            private: { limit: 50 as const, sort: "edited" as const },
          },
        },
        base.tabs[1],
      ],
      dismissed: [],
    };
    const result = moveSidebarItem(layout, "private", source.id, "chat");
    expect(visibleItems(result.tabs[0])).not.toContain("private");
    expect(visibleItems(result.tabs[1])).toContain("private");
    expect(displayFor(result.tabs[1], "private")).toEqual({
      limit: 50,
      sort: "edited",
    });
    const duplicate = { ...layout, tabs: [source, result.tabs[1]] };
    expect(moveSidebarItem(duplicate, "private", source.id, "chat")).toBe(
      duplicate,
    );
  });
  it("restores agent chat filters on the chat section only", () => {
    const withFilter = (scope:string,section="chats")=>parseTab({...base.tabs[1],sections:{
      [section]: {limit:10,chatFilter:scope}
    }});
    for(const scope of ["agents","all","archived"]){
      const tab=withFilter(scope);
      expect(tab).not.toBeNull();
      expect(displayFor(tab!,"chats")).toMatchObject({limit:10,chatFilter:scope});
    }
    expect(withFilter("pinned")).toBeNull();
    expect(withFilter("archived","agents")).toBeNull();
  });
  it("keeps custom tab names and display choices across a reload", () => {
    const saved = { ...base, hideNames: true };
    expect(
      parseSidebarLayout(JSON.parse(JSON.stringify(saved)))?.hideNames,
    ).toBe(true);
    expect(displayFor(base.tabs[1], "chats").limit).toBe(50);
  });
  it("uses control number without stealing tab, IME or modified shortcuts", () => {
    const key = {
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      key: "3",
      isComposing: false,
    };
    expect(sidebarTabNumber(key)).toBe(2);
    for (const extra of [
      { key: "0" },
      { key: "7" },
      { isComposing: true },
      { metaKey: true },
      { altKey: true },
      { shiftKey: true },
      { ctrlKey: false },
    ]) {
      expect(sidebarTabNumber({ ...key, ...extra })).toBe(-1);
    }
  });
});
