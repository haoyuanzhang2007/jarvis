import { describe, expect, it } from "vitest";
import type { PageTreeNode } from "@/server/queries/workspaces";
import { libraryRows, type LibraryMeta } from "./library-index";

const pages = new Map<string, PageTreeNode>();
const metadata: LibraryMeta[] = [];
function add(
  id: string,
  parentId: string | null,
  position: number,
  age: number,
) {
  pages.set(id, {
    id,
    title: id,
    icon: null,
    parentId,
    position,
    type: id === "Table" ? "DATABASE" : "PAGE",
    teamspaceId: null,
    isFavorite: false,
  });
  metadata.push([id, age, age, "Ada", id === "Note 2"]);
}
add("Note 10", null, 2, 20);
add("Table", null, 1, 30);
add("Note 2", "Table", 1, 10);
add("Child", "Note 2", 0, 5);
const opts = {
  pages,
  metadata,
  visits: [
    { pageId: "Note 2", visitedAt: 500 },
    { pageId: "Table", visitedAt: 700 },
  ],
  section: "private",
  search: "",
  sort: "default",
  filter: "all",
  expanded: new Set<string>(),
  locale: "en",
  now: 1000,
} as const;
const rows = (options: Partial<Parameters<typeof libraryRows>[0]> = {}) =>
  libraryRows({ ...opts, ...options });
const ids = (options: Parameters<typeof rows>[0]) =>
  rows(options).map((r) => r.page.id);

describe("library table", () => {
  it("expands just the requested branches, preserving sibling order", () => {
    expect(ids({})).toEqual(["Table", "Note 10"]);
    expect(
      rows({ expanded: new Set(["Table", "Note 2"]) }).map((r) => [
        r.page.id,
        r.depth,
        r.hasChildren,
      ]),
    ).toEqual([
      ["Table", 0, true],
      ["Note 2", 1, true],
      ["Child", 2, false],
      ["Note 10", 0, false],
    ]);
    expect(ids({ section: "databases" })).toEqual(["Table"]);
  });
  it("does not hide a shared child under a breadcrumb-only ancestor", () => {
    expect(ids({ metadata: metadata.slice(2) })).toEqual(["Note 2"]);
    expect(ids({ metadata: [] })).toEqual([]);
  });
  it("matches names, authors and parents through collapsed branches", () => {
    expect(ids({ search: " ＴＡＢＬＥ " })).toEqual(["Table", "Note 2"]);
    expect(ids({ search: "ada", filter: "nested", sort: "created" })).toEqual([
      "Note 2",
      "Child",
    ]);
    expect(ids({ section: "pages", sort: "asc" })).toEqual([
      "Child",
      "Note 2",
      "Note 10",
    ]);
    expect(ids({ filter: "week", now: 9 * 86400000 })).toEqual([]);
  });
  it("orders visits and excludes non-visited entries and duplicates", () => {
    expect(ids({ section: "recents", expanded: new Set(["Table"]) })).toEqual([
      "Table",
      "Note 2",
    ]);
    expect(ids({ section: "favorites" })).toEqual(["Note 2"]);
  });
});
