/** Search constraints shared by the desktop chooser and its server action. */
export const SEARCH_ORDERS = {
  relevance: "Best matches",
  editedDesc: "Last edited · newest first",
  editedAsc: "Last edited · oldest first",
  createdDesc: "Created · newest first",
  createdAsc: "Created · oldest first",
} as const;

export type SearchOrder = keyof typeof SEARCH_ORDERS;
export type SearchDate = {
  field: "createdAt" | "updatedAt";
  /** Local midnight, inclusive at the start and exclusive at the end. */
  from?: number;
  until?: number;
};
export type SearchFilters = {
  order: SearchOrder;
  titleOnly: boolean;
  parents: string[];
  authors: string[];
  teams: string[];
  date?: SearchDate;
};

export const DEFAULT_SEARCH_FILTERS: SearchFilters = {
  order: "relevance",
  titleOnly: false,
  parents: [],
  authors: [],
  teams: [],
};

export function isFiltered(filters: SearchFilters) {
  return filters.order !== "relevance" || filters.titleOnly || Boolean(filters.date) ||
    filters.parents.length > 0 || filters.authors.length > 0 || filters.teams.length > 0;
}

/** Construct the day boundary in the user's zone, even across DST. */
export function searchDayRange(days: 1 | 7 | 30, field: SearchDate["field"], now = new Date()): SearchDate {
  const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).getTime();
  return { field, from: day(1 - days), until: day(1) };
}

/** Include descendant pages of any selected root. Walk only authorized edges. */
export function searchDescendants(
  pages: readonly { id: string; parentId: string | null }[],
  parents: readonly string[],
): Set<string> {
  const children = new Map<string, string[]>();
  const visible = new Set(pages.map(page => page.id));
  for (const { id, parentId } of pages) {
    if (!parentId) continue;
    const branch = children.get(parentId) ?? [];
    branch.push(id);
    children.set(parentId, branch);
  }
  const queue = parents.filter(id => visible.has(id));
  const result = new Set<string>();
  const visited = new Set<string>();
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i];
    if (visited.has(node)) continue;
    visited.add(node);
    for (const child of children.get(node) ?? []) {
      if (child !== node) result.add(child);
      if (!visited.has(child)) queue.push(child);
    }
  }
  return result;
}

export function searchDestinations(query: string, member: boolean) {
  const value = query.trim().toLowerCase();
  if (!value) return [];
  return [
    { page: "", name: "Home", terms: ["home", "首页", "主页"] },
    { page: "/inbox", name: "Inbox", terms: ["inbox", "收件箱", "通知"] },
    { page: "/settings", name: "Settings", terms: ["settings", "preferences", "设置", "偏好"] },
    ...(member ? [
      { page: "/templates", name: "Templates", terms: ["templates", "模板"] },
      { page: "/trash", name: "Trash", terms: ["trash", "bin", "回收站"] },
    ] : []),
  ].filter(destination => destination.terms.some(term => term.startsWith(value)));
}
