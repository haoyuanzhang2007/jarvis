import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { searchDescendants, SEARCH_ORDERS, type SearchFilters } from "@/lib/quick-find-filters";
import { searchPages } from "./search";
import type { SearchPageType } from "@/lib/live-search";
import { makeSnippet } from "@/lib/search";

const checkedIds = z.array(z.string().min(1).max(150)).max(100);
const timestamp = z.number().int().min(-8640000000000000).max(8640000000000000).optional();
export const searchFilterSchema = z.object({
  order: z.enum(Object.keys(SEARCH_ORDERS) as [keyof typeof SEARCH_ORDERS]),
  titleOnly: z.boolean(),
  parents: checkedIds,
  teams: checkedIds,
  authors: checkedIds,
  date: z.object({
    field: z.enum(["createdAt", "updatedAt"]),
    from: timestamp, until: timestamp,
  }).refine(({ from, until }) => (from !== undefined || until !== undefined) &&
    (from === undefined || until === undefined || from < until)).optional(),
}).strict();

const WINDOW = 50;

/** Apply every filter inside the authorized set before taking a result window. */
export async function findInWorkspace(
  workspaceId: string,
  query: string,
  readable: Set<string> | null,
  filters: SearchFilters,
  page?: { offset: number; take: number; type: SearchPageType | null },
) {
  const take = page?.take ?? WINDOW;
  const offset = page?.offset ?? 0;
  if (page?.type === "ticket") return [];
  const { parents, teams, authors, date, order, titleOnly } = filters;
  const where: Prisma.PageWhereInput = {
    workspaceId, deletedAt: null,
    ...(readable && { id: { in: [...readable] } }),
  };
  if (parents.length) {
    // A parent need not match the date or author of the page being searched.
    const nodes = await prisma.page.findMany({ where: { ...where }, select: { id: true, parentId: true } });
    const descendants = searchDescendants(nodes, parents);
    if (!descendants.size) return [];
    where.id = { in: [...descendants] };
  }
  // A database can contain pages and a page can contain databases. Apply
  // the type to hits only, after walking allowed parent edges.
  if (page?.type) where.type = page.type === "database" ? "DATABASE" : "PAGE";
  if (teams.length) where.teamspaceId = { in: teams };
  if (authors.length) where.createdById = { in: authors };
  if (date) {
    where[date.field] = {
      ...(date.from !== undefined && { gte: new Date(date.from) }),
      ...(date.until !== undefined && { lt: new Date(date.until) }),
    };
  }
  const field = order.startsWith("created") ? "createdAt" : "updatedAt";
  const direction = order.endsWith("Asc") ? "asc" : "desc";
  const orderBy: Prisma.PageOrderByWithRelationInput[] = [{ [field]: direction }, { id: "asc" }];
  if (!query || titleOnly) {
    const rows = await prisma.page.findMany({
      where: query ? { ...where, title: { contains: query, mode: "insensitive" } } : where,
      orderBy,
      take, skip: offset,
      select: { id: true, title: true, icon: true, type: true, updatedAt: true, createdAt: true,
        ...(page && { searchText: true }) },
    });
    return rows.map(row => {
      const { searchText, ...entry } = row;
      return { ...entry, snippet: page && searchText ? makeSnippet(searchText, query) : "" };
    });
  }

  let scope = readable;
  if (date || authors.length || teams.length || parents.length || page?.type) {
    const candidates = await prisma.page.findMany({ where, select: { id: true } });
    if (!candidates.length) return [];
    scope = new Set(candidates.map(page => page.id));
  }
  // Use the existing full-text / prefix / typo engine, including its bounded
  // 1,000-result scan for alternate ordering. Return only the chooser window.
  const ranked = await searchPages(workspaceId, query, scope, order === "relevance"
    ? { take, ...(page && {offset, includeBlocks: true}) }
    : { take: 1000 });
  if (order === "relevance" || !ranked.length) return ranked.slice(0, take);

  const snippets = new Map(ranked.map(row => [row.id, row.snippet]));
  const sorted = await prisma.page.findMany({
    where: { ...where, AND: { id: { in: [...snippets.keys()] } } },
    orderBy,
    take, skip: offset,
    select: { id: true, title: true, icon: true, type: true, updatedAt: true, createdAt: true },
  });
  return sorted.map(row => ({ ...row, snippet: snippets.get(row.id) ?? "" }));
}
