import { describe, expect, it } from "vitest";
import { packWorkspaceIndex, unpackWorkspaceIndex } from "./workspace-index";
import type { PageTreeNode } from "@/server/queries/workspaces";

const records: PageTreeNode[] = Array.from({ length: 1000 }, (_, i) => ({
  id: "row-" + i,
  title: "Record " + i,
  icon: null,
  teamspaceId: null,
  type: "PAGE",
  parentId: "db",
  position: i * 1000,
  isFavorite: false,
  coverUrl: null,
  views: [],
}));
const root: PageTreeNode = {
  ...records[0],
  id: "db",
  parentId: null,
  title: "记录",
  type: "DATABASE",
  views: [{ id: "v", name: "Calendar" }],
};

describe("Workspace navigation index", () => {
  it("retains tabs, children, covers, positions and original ordering, even with forward references", () => {
    const tree = [
      {
        ...root,
        id: "child",
        parentId: "row-2",
        title: "🚀\\笔记\n</script>",
        icon: "♥",
        coverUrl: "/api/files/1/c.png",
        teamspaceId: "team",
        isFavorite: true,
      },
      ...records,
      { ...root, isShelf: true as const },
      {
        ...root,
        id: "a",
        parentId: "missing",
        icon: "",
        coverUrl: "",
        position: -1,
      },
    ];
    const packed = packWorkspaceIndex(tree);
    expect(typeof packed).toBe("string");
    expect(packed.length).toBeLessThan(JSON.stringify(tree).length / 3);
    expect(unpackWorkspaceIndex(packed)).toStrictEqual(tree);
  });
  it("preserves the absence of guest-only fields and small list identity", () => {
    const guest = records.map((page) => ({
      ...page,
      views: undefined,
      coverUrl: undefined,
    }));
    expect(unpackWorkspaceIndex(packWorkspaceIndex(guest))).toBe(guest);
    const small = [root];
    expect(unpackWorkspaceIndex(packWorkspaceIndex(small))).toBe(small);
  });
  it("doesn't spread extra query fields into the compact index", () => {
    const packed = packWorkspaceIndex([
      ...records,
      {
        ...root,
        views: [
          Object.assign({ id: "v", name: "Board" }, { config: "private" }),
        ],
      },
    ]);
    expect(packed).not.toContain("private");
  });
});
