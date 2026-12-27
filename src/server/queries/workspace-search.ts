import type { SearchPageType } from "@/lib/live-search";
import { DEFAULT_SUMMARY_LENGTH } from "@/lib/page-summary";
import { pageTeaser } from "@/lib/search-teaser";
import { isFiltered, type SearchFilters } from "@/lib/quick-find-filters";
import { findInWorkspace } from "./quick-find";

const PAGE_SIZE = 50;

export async function workspaceSearch(
  workspaceId: string,
  query: string,
  readable: Set<string> | null,
  filters: SearchFilters,
  type: SearchPageType | null,
  offset = 0,
) {
  const term = query.trim();
  if (!term && !isFiltered(filters) && !type) return { results: [], nextOffset: null };
  const hits = await findInWorkspace(workspaceId, term, readable, filters, {
    type, take: PAGE_SIZE + 1, offset,
  });
  // Rich documents may contain megabytes of content. Only the bounded,
  // match-aware excerpt needs to cross the server/client boundary.
  return {
    results: hits.slice(0, PAGE_SIZE).map(row => ({
      id: row.id,
      title: row.title ?? "",
      icon: row.icon,
      type: row.type,
      updatedAt: row.updatedAt.getTime(),
      snippet: pageTeaser(row, DEFAULT_SUMMARY_LENGTH, term),
    })),
    nextOffset: hits.length > PAGE_SIZE ? offset + PAGE_SIZE : null,
  };
}
