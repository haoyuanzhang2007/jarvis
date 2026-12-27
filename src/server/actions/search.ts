"use server";

import { requireUser } from "@/lib/auth";
import { canPerformWorkspaceAction, getWorkspaceAccess } from "@/lib/permissions";
import { searchScopeFor } from "@/lib/guest-access";
import { prisma } from "@/lib/db";
import { DEFAULT_SEARCH_FILTERS, isFiltered, type SearchFilters } from "@/lib/quick-find-filters";
import { findInWorkspace, searchFilterSchema } from "@/server/queries/quick-find";
import { workspaceSearch } from "@/server/queries/workspace-search";
import { searchType, type SearchPageType } from "@/lib/live-search";
import type { SummaryBlock } from "@/lib/page-summary";

export type QuickFindResult = {
  id: string;
  title: string;
  icon: string | null;
  type: string;
  snippet: string;
  updatedAt?: number;
  createdAt?: number;
  /** Optional for callers that already have the document in memory. */
  blocks?: SummaryBlock[];
};

/**
 * Quick-find search (⌘P). Scoped for guests exactly like the search page, so the
 * palette can never surface a page the viewer may not open.
 */
export async function quickFindAction(
  workspaceId: string,
  query: string,
  filters: SearchFilters = DEFAULT_SEARCH_FILTERS,
): Promise<QuickFindResult[] | { error: string }> {
  const user = await requireUser();
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access) return { error: "Workspace not found." };
  const parsed = searchFilterSchema.safeParse(filters);
  if (typeof query !== "string" || query.length > 1000 || !parsed.success) return { error: "Invalid search filters." };
  if (!query.trim() && !isFiltered(parsed.data)) return [];
  if (parsed.data.authors.length && !canPerformWorkspaceAction(access.role, "viewMemberDirectory")) {
    return { error: "You cannot filter by creator." };
  }
  const readableIds = await searchScopeFor(user.id, workspaceId, access.role);
  const results = await findInWorkspace(workspaceId, query.trim(), readableIds, parsed.data);
  return results.map((result) => ({
    id: result.id,
    title: result.title ?? "Untitled",
    icon: result.icon,
    type: result.type,
    snippet: result.snippet ?? "",
    updatedAt: result.updatedAt.getTime(),
    ...("createdAt" in result && result.createdAt instanceof Date && { createdAt: result.createdAt.getTime() }),
  }));
}

/** Only populate the creator chooser on demand. Never expose emails or guest-only metadata. */
export async function searchAuthorsAction(workspaceId: string) {
  const user = await requireUser();
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access || !canPerformWorkspaceAction(access.role, "viewMemberDirectory")) return [];
  return prisma.user.findMany({
    where: { pagesCreated: { some: { workspaceId, deletedAt: null } } },
    select: { id: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
}

/** Next window of search results (the search page's "Load more"). */
export async function loadMoreSearchAction(input: {
  workspaceId: string;
  query: string;
  offset: number;
  filters?: SearchFilters;
  type?: SearchPageType | null;
}): Promise<
  | { ok: true; results: QuickFindResult[]; nextOffset: number | null }
  | { error: string }
> {
  try {
    const user = await requireUser();
    const access = await getWorkspaceAccess(user.id, input.workspaceId);
    if (!access) return { error: "Workspace not found." };
    const parsed = searchFilterSchema.safeParse(input.filters ?? DEFAULT_SEARCH_FILTERS);
    const type = searchType(input.type);
    if (typeof input.query !== "string" || input.query.length > 1000 || !parsed.success ||
        !Number.isSafeInteger(input.offset) || input.offset < 0 || input.offset > 2147483596 ||
        (input.type != null && type !== input.type)) {
      return { error: "Invalid search filters." };
    }
    if (parsed.data.authors.length && !canPerformWorkspaceAction(access.role, "viewMemberDirectory")) {
      return { error: "You cannot filter by creator." };
    }
    const visiblePageIds = await searchScopeFor(user.id, input.workspaceId, access.role);
    const page = await workspaceSearch(input.workspaceId, input.query, visiblePageIds, parsed.data, type, input.offset);
    return { ok: true, ...page };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not load more results." };
  }
}
