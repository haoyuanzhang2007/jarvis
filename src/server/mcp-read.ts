import type { WorkspaceRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { searchPages, searchPagesPage } from "@/server/queries";
import { applyFilters, applyFilterTree, type Filter, type FilterNode } from "@/lib/database-query";

type RpcParams = Record<string, unknown>;

export const asString = (value: unknown): string => (typeof value === "string" ? value : "");
const isFilterTree = (value: unknown): value is FilterNode =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  ("and" in value || "or" in value);
const asNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/* ------------------------------------------------------------------ */
/* Read tools                                                          */
/* ------------------------------------------------------------------ */

export type ExecContext = {
  workspaceId: string;
  userId: string;
  /** The workspace role, used for page-level `PagePermission` checks. */
  role: WorkspaceRole;
  /**
   * The pages the caller may read in this workspace; `null` means "all of them"
   * (every role but `GUEST`).
   */
  visiblePageIds: Set<string> | null;
};

/**
 * Whether a page is inside the caller's scope. A page outside the scope is
 * reported as *missing* rather than forbidden: "exists but not visible" would
 * confirm the page's existence.
 *
 * The check short-circuits before the query, so an out-of-scope page costs no
 * database round trip while a page that does not exist costs one — the
 * response bodies are byte-identical but the timings are not. That side
 * channel is accepted on purpose: latency is not treated as a confidentiality
 * boundary here, because the answer a caller gets is the same either way and
 * a scope-checked query would only hide the difference behind a similar
 * constant.
 */
export function inScope(visiblePageIds: Set<string> | null, pageId: string): boolean {
  return visiblePageIds === null || visiblePageIds.has(pageId);
}

async function loadPage(
  pageId: string,
  workspaceId: string,
  visiblePageIds: Set<string> | null,
) {
  if (!inScope(visiblePageIds, pageId)) return null;
  return prisma.page.findFirst({
    where: { id: pageId, workspaceId },
    select: {
      id: true,
      title: true,
      icon: true,
      type: true,
      content: true,
      updatedAt: true,
    },
  });
}

async function loadComments(
  pageId: string,
  workspaceId: string,
  resolved: boolean | undefined,
  visiblePageIds: Set<string> | null,
) {
  if (!inScope(visiblePageIds, pageId)) return null;
  const page = await prisma.page.findFirst({ where: { id: pageId, workspaceId }, select: { id: true } });
  if (!page) return null;
  return prisma.comment.findMany({
    where: { pageId, ...(typeof resolved === "boolean" ? { resolved } : {}) },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      body: true,
      parentId: true,
      blockId: true,
      propertyId: true,
      quote: true,
      resolved: true,
      createdAt: true,
      author: { select: { id: true, name: true } },
    },
  });
}

async function loadDatabase(
  databaseId: string,
  workspaceId: string,
  visiblePageIds: Set<string> | null,
) {
  if (!inScope(visiblePageIds, databaseId)) return null;
  const database = await prisma.page.findFirst({
    where: { id: databaseId, workspaceId, type: "DATABASE" },
    select: { id: true, title: true, icon: true, updatedAt: true },
  });
  if (!database) return null;
  const properties = await prisma.property.findMany({
    where: { databasePageId: databaseId },
    orderBy: { position: "asc" },
    select: { id: true, name: true, type: true, config: true, position: true },
  });
  return { database, properties };
}

async function loadRows(
  databaseId: string,
  workspaceId: string,
  take: number,
  visiblePageIds: Set<string> | null,
  skip = 0,
) {
  // The rows *are* the database's content, so a caller who may open the
  // database may read its rows — the database itself has to be in scope, so no
  // other database's rows are reachable.
  if (!inScope(visiblePageIds, databaseId)) return null;
  const database = await prisma.page.findFirst({
    where: { id: databaseId, workspaceId, type: "DATABASE" },
    select: { id: true },
  });
  if (!database) return null;
  const rows = await prisma.page.findMany({
    where: { parentId: databaseId, workspaceId, deletedAt: null },
    orderBy: { position: "asc" },
    take,
    skip,
    select: {
      id: true,
      title: true,
      icon: true,
      updatedAt: true,
      propertyValues: { select: { propertyId: true, value: true } },
    },
  });
  return rows;
}

export async function runReadTool(name: string, args: RpcParams, ctx: ExecContext): Promise<unknown> {
  switch (name) {
    case "search_pages": {
      const limit = asNumber(args.limit) ?? 20;
      const sort = asString(args.sort) || "relevance";
      // `null` means "sees everything" ? only a caller whose role covers the
      // whole workspace gets it, a guest's search is narrowed to their pages.
      if (sort === "last_edited") {
        const all = await searchPages(ctx.workspaceId, asString(args.query), ctx.visiblePageIds, {
          take: 1000,
        });
        const ordered = [...all].sort(
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
        );
        const offset = Math.max(0, Number(asString(args.cursor)) || 0);
        const pages = ordered.slice(offset, offset + limit).map((row) => ({
          id: row.id,
          title: row.title,
          type: row.type,
          snippet: row.snippet,
          updatedAt: row.updatedAt,
        }));
        return {
          pages,
          has_more: offset + limit < ordered.length,
          next_cursor: offset + limit < ordered.length ? String(offset + limit) : null,
        };
      }
      const page = await searchPagesPage(ctx.workspaceId, asString(args.query), ctx.visiblePageIds, {
        limit,
        cursor: asString(args.cursor) || null,
      });
      return {
        pages: page.items.map((row) => ({
          id: row.id,
          title: row.title,
          type: row.type,
          snippet: row.snippet,
          updatedAt: row.updatedAt,
        })),
        has_more: page.hasMore,
        next_cursor: page.nextCursor,
      };
    }
    case "get_page": {
      const page = await loadPage(asString(args.pageId), ctx.workspaceId, ctx.visiblePageIds);
      if (!page) throw new Error("Page not found.");
      return page;
    }
    case "list_databases": {
      const databases = await prisma.page.findMany({
        where: {
          workspaceId: ctx.workspaceId,
          type: "DATABASE",
          deletedAt: null,
          ...(ctx.visiblePageIds ? { id: { in: [...ctx.visiblePageIds] } } : {}),
        },
        orderBy: { position: "asc" },
        select: { id: true, title: true, icon: true, updatedAt: true },
      });
      return { databases };
    }
    case "query_database_rows": {
      const databaseId = asString(args.databaseId);
      const pageSize = asNumber(args.pageSize) ?? 50;
      const offset = Math.max(0, asNumber(args.offset) ?? 0);
      const filter = args.filter;
      if (
        filter !== undefined &&
        (typeof filter !== "object" || filter === null || Array.isArray(filter))
      ) {
        throw new Error("filter must be a filter object.");
      }
      if (filter !== undefined) {
        // Filtering happens after the bounded read because the row values are
        // Postgres JSON. The read is capped, so a pathological filter cannot
        // turn a single MCP call into an unbounded table scan.
        const database = await prisma.page.findFirst({
          where: {
            id: databaseId,
            workspaceId: ctx.workspaceId,
            type: "DATABASE",
            deletedAt: null,
            ...(ctx.visiblePageIds ? { id: { in: [...ctx.visiblePageIds] } } : {}),
          },
          select: { id: true },
        });
        if (!database) throw new Error("Database not found.");
        const [properties, allRows] = await Promise.all([
          prisma.property.findMany({
            where: { databasePageId: databaseId },
            select: { id: true, name: true, type: true, config: true },
          }),
          prisma.page.findMany({
            where: { parentId: databaseId, workspaceId: ctx.workspaceId, deletedAt: null },
            orderBy: { position: "asc" },
            take: 1000,
            select: {
              id: true,
              title: true,
              icon: true,
              updatedAt: true,
              propertyValues: { select: { propertyId: true, value: true } },
            },
          }),
        ]);
        const queryRows = allRows.map((row) => ({
          id: row.id,
          title: row.title,
          icon: row.icon,
          propertyValues: row.propertyValues,
        }));
        const filtered = isFilterTree(filter)
          ? applyFilterTree(queryRows, properties as never, [filter])
          : applyFilters(queryRows, properties as never, [filter as Filter]);
        return {
          rows: filtered.slice(offset, offset + pageSize),
          total: filtered.length,
          next_offset:
            offset + pageSize < filtered.length ? offset + pageSize : null,
        };
      }
      const rows = await loadRows(
        databaseId,
        ctx.workspaceId,
        pageSize,
        ctx.visiblePageIds,
        offset,
      );
      if (rows === null) throw new Error("Database not found.");
      return { rows, next_offset: rows.length === pageSize ? offset + pageSize : null };
    }
    case "get_comments": {
      const resolved = typeof args.resolved === "boolean" ? args.resolved : undefined;
      const comments = await loadComments(
        asString(args.pageId),
        ctx.workspaceId,
        resolved,
        ctx.visiblePageIds,
      );
      if (comments === null) throw new Error("Page not found.");
      return { comments };
    }
    default:
      throw new Error(`Unknown read tool "${name}".`);
  }
}

/* ------------------------------------------------------------------ */
/* Resource reads                                                      */
/* ------------------------------------------------------------------ */

export async function runResource(template: string, params: Record<string, string>, ctx: ExecContext): Promise<unknown> {
  switch (template) {
    case "notion://pages/{pageId}": {
      const page = await loadPage(params.pageId, ctx.workspaceId, ctx.visiblePageIds);
      if (!page) throw new Error("Page not found.");
      return page;
    }
    case "notion://pages/{pageId}/comments": {
      const comments = await loadComments(params.pageId, ctx.workspaceId, undefined, ctx.visiblePageIds);
      if (comments === null) throw new Error("Page not found.");
      return { comments };
    }
    case "notion://databases/{databaseId}": {
      const database = await loadDatabase(params.databaseId, ctx.workspaceId, ctx.visiblePageIds);
      if (!database) throw new Error("Database not found.");
      return database;
    }
    case "notion://databases/{databaseId}/rows": {
      const rows = await loadRows(params.databaseId, ctx.workspaceId, 100, ctx.visiblePageIds);
      if (rows === null) throw new Error("Database not found.");
      return { rows };
    }
    default:
      throw new Error("Unknown resource.");
  }
}

