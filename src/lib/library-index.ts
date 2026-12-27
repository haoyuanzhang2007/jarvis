import type { PageTreeNode } from "@/server/queries/workspaces";
import type { RecentPage } from "./recent-pages";

export type LibraryMeta = [
  id: string,
  created: number,
  modified: number,
  author: string,
  favorite: boolean,
];
export type PageList =
  | "recents"
  | "favorites"
  | "private"
  | "pages"
  | "databases";
export type LibraryOrder =
  | "default"
  | "asc"
  | "desc"
  | "created"
  | "edited"
  | "visited";
export type LibraryFilter =
  | "all"
  | "week"
  | "today"
  | "nested"
  | "root"
  | "favorites";
export type LibraryRow = {
  page: PageTreeNode;
  created: number;
  modified: number;
  author: string;
  favorite: boolean;
  visited: number;
  depth: number;
  hasChildren: boolean;
};

export function libraryRows({
  pages,
  metadata,
  visits,
  section,
  search,
  sort,
  filter,
  expanded,
  locale,
  now,
}: {
  pages: ReadonlyMap<string, PageTreeNode>;
  metadata: readonly LibraryMeta[];
  visits: readonly RecentPage[];
  section: PageList;
  search: string;
  sort: LibraryOrder;
  filter: LibraryFilter;
  expanded: Set<string>;
  locale: string;
  now: number;
}): LibraryRow[] {
  const dates = new Map(visits.map((r) => [r.pageId, r.visitedAt]));
  const children = new Map<string, LibraryRow[]>(),
    rows: LibraryRow[] = [];
  const readable = new Set(metadata.map((row) => row[0]));
  const term = search.trim().normalize("NFKC").toLocaleLowerCase();
  for (const [id, created, modified, author, favorite] of metadata) {
    const page = pages.get(id);
    if (!page) continue;
    const row = {
      page,
      created,
      modified,
      author,
      favorite,
      visited: dates.get(id) ?? 0,
      depth: 0,
      hasChildren: false,
    };
    if (page.parentId) {
      const list = children.get(page.parentId) ?? [];
      list.push(row);
      children.set(page.parentId, list);
    }
    rows.push(row);
  }
  const matches = (row: LibraryRow) => {
    if (filter === "root" && row.page.parentId) return false;
    if (filter === "nested" && !row.page.parentId) return false;
    if (filter === "favorites" && !row.favorite) return false;
    if (filter === "week" && now - row.modified > 7 * 86400000) return false;
    if (
      filter === "today" &&
      new Date(now).toDateString() !== new Date(row.modified).toDateString()
    )
      return false;
    return (
      !term ||
      [
        row.page.title,
        row.author,
        pages.get(row.page.parentId ?? "")?.title ?? "",
      ].some((s) => s.normalize("NFKC").toLocaleLowerCase().includes(term))
    );
  };
  const compare = (a: LibraryRow, b: LibraryRow) => {
    if (sort === "asc" || sort === "desc")
      return (
        (sort === "asc" ? 1 : -1) *
        a.page.title.localeCompare(b.page.title, locale, { numeric: true })
      );
    if (sort === "edited") return b.modified - a.modified;
    if (sort === "created") return b.created - a.created;
    if (sort === "visited" || (sort === "default" && section === "recents"))
      return b.visited - a.visited;
    return a.page.position - b.page.position;
  };
  const roots = rows
    .filter(
      (row) =>
        matches(row) &&
        (section === "recents"
          ? !!row.visited
          : section === "favorites"
            ? row.favorite
            : section === "databases"
              ? row.page.type === "DATABASE"
              : section === "pages"
                ? row.page.type === "PAGE"
                : !row.page.teamspaceId &&
                  (!row.page.parentId ||
                    term ||
                    filter !== "all" ||
                    !readable.has(row.page.parentId))),
    )
    .sort(compare);
  const flat: LibraryRow[] = [];
  const seen = new Set<string>();
  const stack = roots.reverse();
  while (stack.length) {
    const row = stack.pop()!;
    if (seen.has(row.page.id)) continue;
    seen.add(row.page.id);
    const sub = (children.get(row.page.id) ?? []).filter(matches);
    flat.push({ ...row, hasChildren: !!sub.length });
    if (expanded.has(row.page.id)) {
      for (const item of sub.sort(compare).reverse())
        stack.push({ ...item, depth: row.depth + 1 });
    }
  }
  return flat;
}
