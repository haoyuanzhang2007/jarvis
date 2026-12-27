import { describe, expect, it } from "vitest";
import { visibleBranches } from "./sidebar-pages";
import type { PageTreeNode } from "@/server/queries/workspaces";
function row(id: string, parentId: string | null, stamp = 0): PageTreeNode {
  return {
    id,
    parentId,
    position: 0,
    updatedAt: new Date(stamp),
    title: id,
    teamspaceId: null,
    icon: null,
    type: "PAGE",
    isFavorite: false,
  };
}
const pages = [
  row("a", null, 5),
  row("aa", "a"),
  row("aaa", "aa"),
  row("b", null, 1),
  row("c", null, 10),
  row("bb", "b"),
];
describe("private section", () => {
  it("keeps the full tree when no limit applies", () => {
    expect(visibleBranches(pages, 10, "manual", undefined).tree).toBe(pages);
  });
  it("hides whole branches and keeps the deep linked root", () => {
    const result = visibleBranches(pages, 1, "manual", "b");
    expect(result.hasMore).toBe(true);
    expect(result.tree.map((r) => r.id)).toEqual(["a", "b", "aa", "aaa", "bb"]);
    expect(
      visibleBranches(pages, 1, "edited", undefined).tree.map((r) => r.id),
    ).toEqual(["c"]);
    expect(pages[0].id).toBe("a");
  });
  it("respects explicit collapse even with an active child", () => {
    expect(visibleBranches(pages, 20, "edited", "a", true).tree).toEqual([]);
  });
});
