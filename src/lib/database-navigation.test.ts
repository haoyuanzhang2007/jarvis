import { describe, expect, it } from "vitest";
import { parseViewConfig } from "./database-query";
import {
  moveView, resolveViewId, rowOpenMode, sameViews, viewHref, viewNavigationRows, visibleViewTabs,
} from "./database-navigation";
import type { PageTreeNode } from "@/server/queries";

describe("desktop view navigation", () => {
  it("prefers an explicit view over device history and ignores deleted IDs", () => {
    expect(resolveViewId(["a", "b"], "a", "b")).toBe("a");
    expect(resolveViewId(["a", "b"], "gone", "b")).toBe("b");
    expect(resolveViewId(["a", "b"], null, "gone")).toBe("a");
    expect(resolveViewId([], "a", "b")).toBe("");
    expect(viewHref("my space", "ab", "c&secret")).toBe("/w/my%20space/ab?v=c%26secret");
  });

  it("preserves valid opening preferences only, independently of layout", () => {
    expect(rowOpenMode("GALLERY")).toBe("center");
    expect(rowOpenMode("CALENDAR")).toBe("center");
    expect(rowOpenMode("GALLERY", "side")).toBe("side");
    expect(rowOpenMode("TABLE", "page")).toBe("page");
    expect(rowOpenMode("BOARD", true)).toBe("side");
    expect(parseViewConfig({ openPagesIn: "page" })).toEqual({ openPagesIn: "page" });
    expect(parseViewConfig({ openPagesIn: "popup" })).toEqual({});
  });

  it("moves a tab to either edge of another without mutating the input", () => {
    const input = ["a", "b", "c"];
    expect(moveView(input, "a", "b", true)).toEqual(["b", "a", "c"]);
    expect(moveView(input, "c", "a", false)).toEqual(["c", "a", "b"]);
    expect(moveView(input, "a", "missing", true)).toEqual(input);
    expect(sameViews(input, ["b", "a", "c"])).toBe(true);
    expect(sameViews(input, ["b", "a", "a"])).toBe(false);
    expect(sameViews(input, ["b", "a", "d"])).toBe(false);
    expect(input).toEqual(["a", "b", "c"]);
  });

  it("reserves room for the overflow trigger only when necessary", () => {
    expect(visibleViewTabs([60, 90, 70], 2, 220, 60)).toEqual([0, 1, 2]);
    expect(visibleViewTabs([60, 90, 70], 2, 190, 60)).toEqual([0, 2]);
    expect(visibleViewTabs([60, 90, 70], 1, 100, 60)).toEqual([1]);
    expect(visibleViewTabs([60, 90, 70], 1, 0, 60)).toEqual([1]);
  });

  it("projects view links without turning rows or guest-only ancestors into navigable views", () => {
    const base: PageTreeNode = {
      id: "db", type: "DATABASE", title: "Work", icon: null, parentId: null,
      teamspaceId: null, isFavorite: false, position: 0,
    };
    const row: PageTreeNode = { ...base, id: "r", type: "PAGE", parentId: "db" };
    const child = { ...row, id: "c", parentId: "r" };
    const db = { ...base, views: [{ id: "t", name: "Table" }, { id: "b", name: "Board" }] };
    expect(viewNavigationRows([base, row, child])).toEqual([base, row, child]);
    expect(viewNavigationRows([db, row, child]).map(node => node.id)).toEqual(["db", "view:t", "view:b"]);
  });
});
