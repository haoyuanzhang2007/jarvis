import { describe, expect, it } from "vitest";
import {
  adjacentTab,
  moveTab,
  visitTab,
  parseTabPreferences,
  lastActivePage,
  tabLocation,
} from "./workspace-tabs";

const tab = (pageId: string) => ({ pageId, visitedAt: 1 });
const original = [tab("a"), tab("b"), tab("c")];

describe("workspace document tabs", () => {
  it("reuses the selected slot for normal navigation", () => {
    expect(visitTab(original, "b", tab("d"), false)).toEqual([
      tab("a"),
      tab("d"),
      tab("c"),
    ]);
    expect(original[1].pageId).toBe("b");
  });
  it("adds a tab for explicit requests, or after a direct link", () => {
    expect(visitTab(original, "b", tab("d"), true)).toEqual([
      ...original,
      tab("d"),
    ]);
    expect(visitTab(original, null, tab("d"), false)).toEqual([
      ...original,
      tab("d"),
    ]);
  });
  it("switches to an existing tab in place even when opened from search", () => {
    const refreshed = { pageId: "a", visitedAt: 3 };
    expect(visitTab(original, "b", refreshed, true)).toEqual([
      refreshed,
      tab("b"),
      tab("c"),
    ]);
  });
  it("reorders both ways and ignores stale drag targets", () => {
    expect(moveTab(original, "a", "c")).toEqual([tab("b"), tab("c"), tab("a")]);
    expect(moveTab(original, "c", "a")).toEqual([tab("c"), tab("a"), tab("b")]);
    expect(moveTab(original, "b", "deleted")).toBe(original);
  });
  it("wraps keyboard tab navigation, including from a utility view", () => {
    expect(adjacentTab(["a", "b"], "a", -1)).toBe("b");
    expect(adjacentTab(["a", "b"], "b", 1)).toBe("a");
    expect(adjacentTab(["a", "b"], null, -1)).toBe("b");
    expect(adjacentTab([], null, 1)).toBeNull();
  });
});

describe("desktop tab preferences", () => {
  it("defaults to search and hover previews, ignoring invalid saved commands", () => {
    const defaults = { autoHide: false, search: true, preview: true, startup: "home" };
    for (const value of [
      null,
      "{",
      "null",
      "[]",
      '{"startup":"https://bad","search":"false"}',
    ])
      expect(parseTabPreferences(value)).toEqual(defaults);
    expect(
      parseTabPreferences('{"startup":"last","search":false,"preview":false}'),
    ).toEqual({ autoHide: false, search: false, preview: false, startup: "last" });
    expect(parseTabPreferences('{"autoHide":true}').autoHide).toBe(true);
    expect(parseTabPreferences('{"autoHide":"true"}').autoHide).toBe(false);
  });
  it("returns only a page still visible in this workspace", () => {
    const pages = new Map([["ok", {}]]);
    expect(
      lastActivePage(
        JSON.stringify([null, { pageId: "foreign" }, { pageId: "ok" }]),
        pages,
      ),
    ).toBe("ok");
    expect(
      lastActivePage(JSON.stringify([{ pageId: "javascript:foo" }]), pages),
    ).toBeNull();
    expect(lastActivePage("bad history", pages)).toBeNull();
  });
  it("restores only an existing view of this database", () => {
    const db = { id: "recipes", views: [{ id: "one" }] };
    expect(tabLocation("/w/demo/", db, "one")).toBe("/w/demo/recipes?v=one");
    expect(tabLocation("/w/demo/", db, "other")).toBe("/w/demo/recipes");
    expect(tabLocation("/w/demo/", { id: "private?x" }, "one")).toBe(
      "/w/demo/private%3Fx",
    );
  });
});
