import { parseTypeScope } from "./fuzzy";
import { DEFAULT_SEARCH_FILTERS, SEARCH_ORDERS, type SearchFilters, type SearchOrder } from "./quick-find-filters";

export type SearchPageType = "page" | "database" | "ticket";
export type SearchParams = Record<string, string | string[] | undefined>;

export function searchType(value: unknown): SearchPageType | null {
  const type = typeof value === "string" ? parseTypeScope("type:" + value).type : null;
  return type === "page" || type === "database" || type === "ticket" ? type : null;
}

/** Only expose the filters the toolbar can edit. Never pass arbitrary URL
 * keys to a query builder. The server validates this structure again. */
export function readSearch(params: SearchParams) {
  const one = (key: string) => {
    const raw = params[key];
    return (Array.isArray(raw) ? raw[0] : raw) ?? "";
  };
  const ids = (key: string) => {
    const raw = params[key];
    const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return Array.from(new Set(values.filter(id => id.length > 0 && id.length <= 150))).slice(0,100);
  };
  const time = (key: string) => {
    if (!one(key)) return;
    const value = Number(one(key));
    return Number.isInteger(value) && Math.abs(value) <= 8640000000000000 ? value : undefined;
  };
  const order = one("order");
  const filters: SearchFilters = {
    ...DEFAULT_SEARCH_FILTERS,
    order: Object.hasOwn(SEARCH_ORDERS,order) ? order as SearchOrder : "relevance",
    titleOnly: one("title") === "1",
    parents: ids("in"),
    authors: ids("creator"),
    teams: ids("team"),
  };
  const from = time("from"), until = time("until");
  if ((from !== undefined || until !== undefined) &&
      (from === undefined || until === undefined || from < until)) {
    filters.date = {field:one("date") === "created" ? "createdAt" : "updatedAt", from, until};
  }
  return {query: one("q").slice(0,1000).trim(), type: searchType(one("type")), filters};
}

/** Use the same link for the compact finder, full page, and reloads. */
export function searchHref(
  pathname: string,
  query: string,
  type?: string | null,
  filters: SearchFilters = DEFAULT_SEARCH_FILTERS,
): string {
  const params = new URLSearchParams();
  const trimmed = query.trim();
  if (trimmed) params.set("q", trimmed);
  if (type) params.set("type", type);
  if (filters.titleOnly) params.set("title", "1");
  if (filters.order !== "relevance") params.set("order",filters.order);
  for (const id of filters.parents) params.append("in",id);
  for (const id of filters.authors) params.append("creator",id);
  for (const id of filters.teams) params.append("team",id);
  if (filters.date) {
    params.set("date",filters.date.field === "createdAt" ? "created" : "edited");
    if (filters.date.from !== undefined) params.set("from",String(filters.date.from));
    if (filters.date.until !== undefined) params.set("until",String(filters.date.until));
  }
  const suffix = params.toString();
  return suffix ? pathname + "?" + suffix : pathname;
}
