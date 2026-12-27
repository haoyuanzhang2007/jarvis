import { PAGE_SEARCH_LIMIT, searchablePageText } from "@/lib/search";
import { prisma } from "@/lib/db";
import { check, str, type AgentRun, type Args } from "./common";

type Entry = {
  id: string;
  parentId: string | null;
  title: string;
  type: "DATABASE" | "PAGE";
  parentTitle?: string | null;
  depth?: number;
  snippet?: string;
  updatedAt?: Date;
};

const columns = { id: true, parentId: true, title: true, type: true } as const;
const pageSize = 60;

function pageWindow(args: Args) {
  const cursor = str(args.cursor, "0");
  const offset = Number(cursor);
  const limit = Number(args.limit ?? pageSize);
  check(
    /^\d{1,10}$/.test(cursor) &&
      offset <= 2_147_483_647 &&
      Number.isInteger(limit) &&
      limit >= 1 &&
      limit <= 100,
    "Use the cursor from the preceding page.",
  );
  return { offset, limit };
}

// Keep the continuation outside the row budget. Otherwise the general MCP
// payload cap could cut a directory off in the middle of a very long title.
function slice(rows: Entry[], args: Args) {
  const { offset, limit } = pageWindow(args);
  const items: Entry[] = [];
  let room = 24_000;
  for (const row of rows) {
    const size = JSON.stringify(row).length + 1;
    if (items.length >= limit || size > room) break;
    room -= size;
    items.push(row);
  }
  check(!rows.length || items.length > 0, "Directory entry is too large.");
  const next =
    items.length < rows.length ? String(offset + items.length) : null;
  return {
    items,
    more: {
      has_more: next !== null,
      next_cursor: next,
      ...(next === null ? {} : { continueWith: { ...args, cursor: next } }),
    },
  };
}

type Candidate = Entry & { needsBody: boolean };

/** Only explicit phrase searches inspect bodies beyond the index prefix.
 * Keep the ordinary ranked and title paths as light as before. Unmatched
 * candidates count towards the cursor so a continuation never re-reads them. */
async function literalHits(
  workspaceId: string,
  rows: Candidate[],
  args: Args,
  query: string,
) {
  const { offset, limit } = pageWindow(args);
  const pages: Entry[] = [];
  const matches = new Map<string, string | null>();
  const phrase = query.toLowerCase();
  let consumed = 0,
    room = 24_000;
  for (const [index, raw] of rows.entries()) {
    if (pages.length >= limit || index >= Math.max(limit, 60)) break;
    const { needsBody, ...entry } = raw;
    if (needsBody) {
      if (!matches.has(entry.id)) {
        // Up to four large documents in memory at once. Return a continuation
        // even for a sparse match instead of pulling an archive into one turn.
        if (matches.size >= 32) break;
        const ids = rows
          .slice(index)
          .filter((r) => r.needsBody)
          .slice(0, 4)
          .map((r) => r.id);
        const candidates = await prisma.page.findMany({
          where: { workspaceId, deletedAt: null, id: { in: ids } },
          select: { id: true, title: true, content: true },
        });
        for (const id of ids) matches.set(id, null);
        for (const page of candidates) {
          const body = searchablePageText(page.title, page.content);
          const at = body.toLowerCase().indexOf(phrase);
          if (at >= 0) {
            let start = Math.max(0, at - 85);
            if (/[\uDC00-\uDFFF]/.test(body[start])) start--;
            matches.set(
              page.id,
              body.slice(start, start + 500).replace(/[\uD800-\uDBFF]$/, ""),
            );
          }
        }
      }
      const snippet = matches.get(entry.id);
      if (!snippet) {
        consumed++;
        continue;
      }
      entry.snippet = snippet;
    }
    const size = JSON.stringify(entry).length + 1;
    if (size > room) break;
    pages.push(entry);
    room -= size;
    consumed++;
  }
  check(!rows.length || consumed > 0, "Directory entry is too large.");
  const next = consumed < rows.length ? String(offset + consumed) : null;
  return {
    pages,
    has_more: next !== null,
    next_cursor: next,
    ...(next === null ? {} : { continueWith: { ...args, cursor: next } }),
  };
}

/** Only for the local owner's unrestricted workspace source. The external
 * MCP endpoint and guest calls keep their own visibility-aware contracts. */
export async function browseWorkspace(run: AgentRun, name: string, args: Args) {
  check(!run.limit && !run.selectionOnly, "Workspace search is disabled.");
  const { workspaceId } = run;
  const where = { workspaceId, deletedAt: null };
  const { offset, limit } = pageWindow(args);
  if (name === "list_databases") {
    const data = await prisma.page.findMany({
      where: { ...where, type: "DATABASE" },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      skip: offset,
      take: limit + 1,
      select: columns,
    });
    const { items, more } = slice(
      data.map((page) => ({ ...page, title: page.title.slice(0, 512) })),
      args,
    );
    return { databases: items, ...more };
  }
  if (name === "search_pages") {
    const query = str(args.query).trim().replace(/\s+/g, " ");
    const titleOnly = args.match === "title";
    const recent = args.sort === "last_edited";
    if (!titleOnly && args.match !== "phrase" && (!recent || !query)) {
      check(query.length <= 300, "Search using a short phrase.");
      const { searchPages } = await import("@/server/queries/search");
      const count = typeof args.limit === "number" ? limit : 20;
      const matches = await searchPages(workspaceId, query, null, {
        take: count + 1,
        offset,
      });
      const { items, more } = slice(
        matches.map(({ id, title, type, updatedAt, snippet }) => ({
          id,
          title: title.slice(0, 512),
          type,
          updatedAt,
          snippet: snippet.slice(0, 500),
          parentId: null,
        })),
        { ...args, limit: count },
      );
      return {
        pages: items.map(({ id, title, type, updatedAt, snippet }) => ({
          id,
          title,
          type,
          updatedAt,
          snippet,
        })),
        ...more,
      };
    }
    check(
      query.length > 0 && query.length <= 300,
      "Specify a short title or literal phrase.",
    );
    // Substring matching is useful for names, abbreviations, exact quotations
    // and unsegmented Chinese. Treat %, _ and backslashes as ordinary text.
    // Postgres counts code points and UTF-8 bytes. The mirror is limited
    // by JS UTF-16 units. Only four-byte characters add another UTF-16 unit,
    // so (bytes + 2 * codePoints) / 3 safely bounds the number of units.
    // Skip structurally empty rows with a missing/title-only mirror without
    // excluding populated legacy documents in the same situation.
    const deep = args.match === "phrase";
    const window = deep ? Math.max(limit, 60) : limit;
    const rows = await prisma.$queryRaw<Candidate[]>`
      WITH matches AS (
        SELECT p.id, p."parentId", p.type, p.title, p."updatedAt",
          CASE
            WHEN NOT ${deep} OR p.content IS NULL THEN false
            WHEN p."searchText" IS NULL OR p."searchText" IN ('',p.title) THEN
              p.content #> '{content,0}' IS NOT NULL AND (
                p.content #> '{content,1}' IS NOT NULL
                OR (p.content #>> '{content,0,type}') IS DISTINCT FROM 'paragraph'
                OR p.content #> '{content,0,content,0}' IS NOT NULL
                OR p.content #>> '{content,0,text}' IS NOT NULL)
            WHEN octet_length(p."searchText") < ${PAGE_SEARCH_LIMIT - 1} THEN false
            ELSE octet_length(p."searchText") + 2 * char_length(p."searchText") >= ${3 * (PAGE_SEARCH_LIMIT - 1)}
          END AS candidate,
          strpos(lower(p.title),lower(${query})) AS heading,
          CASE WHEN ${titleOnly} THEN 0 ELSE
            strpos(lower(coalesce(p."searchText",'')),lower(${query})) END AS body
        FROM "Page" p
        WHERE p."workspaceId"=${workspaceId} AND p."deletedAt" IS NULL
      ), hits AS (
        SELECT * FROM matches WHERE heading > 0 OR body > 0 OR candidate
        ORDER BY (NOT ${recent} AND lower(title)=lower(${query})) DESC,
          (NOT ${recent} AND heading>0) DESC,(NOT ${recent} AND body>0) DESC,"updatedAt" DESC,id ASC
        LIMIT ${window + 1} OFFSET ${offset}
      )
      SELECT h.id, h."parentId", h.type,h."updatedAt", left(h.title,512) AS title,
        (h.heading=0 AND h.body=0) AS "needsBody",
        left(parent.title,200) AS "parentTitle",
        CASE WHEN h.body > 0 THEN substring(p."searchText" FROM greatest(1,h.body-85) FOR 500) END AS snippet
      FROM hits h JOIN "Page" p ON p.id=h.id AND p."workspaceId"=${workspaceId}
      LEFT JOIN "Page" parent ON parent.id=h."parentId"
        AND parent."workspaceId"=${workspaceId} AND parent."deletedAt" IS NULL
      ORDER BY (NOT ${recent} AND lower(h.title)=lower(${query})) DESC, (NOT ${recent} AND h.heading>0) DESC,
        (NOT ${recent} AND h.body>0) DESC,h."updatedAt" DESC,h.id ASC
    `;
    return literalHits(workspaceId, rows, args, query);
  }
  check(name === "get_page_tree", "Unknown directory request.");
  const rootId = str(args.pageId) || null;
  const root = rootId
    ? await prisma.page.findFirst({
        where: { ...where, id: rootId },
        select: columns,
      })
    : null;
  check(!rootId || root, "Page not found.");
  const depth = Number(args.depth ?? 1);
  check(
    Number.isInteger(depth) && depth >= 1 && depth <= 8,
    "Choose depth 1 through 8.",
  );
  const includeRows = args.includeRows === true;
  // Keep the response flat. Each row carries its parent so a page remains
  // addressable if the previous window ended between sibling groups.
  const rows = await prisma.$queryRaw<Entry[]>`
    WITH RECURSIVE tree AS (
      SELECT p.id,p."parentId",p.type,p.position,1 AS depth
      FROM "Page" p WHERE p."workspaceId"=${workspaceId} AND p."deletedAt" IS NULL
        AND p."parentId" IS NOT DISTINCT FROM ${rootId}::text
        AND p.id IS DISTINCT FROM ${rootId}::text
      UNION ALL
      SELECT child.id,child."parentId",child.type,child.position,tree.depth+1
      FROM tree JOIN "Page" child ON child."parentId"=tree.id
      WHERE child."workspaceId"=${workspaceId} AND child."deletedAt" IS NULL
        AND tree.depth<${depth} AND (${includeRows} OR tree.type<>'DATABASE')
        AND child.id IS DISTINCT FROM ${rootId}::text
    )
    SELECT t.id,t."parentId",t.type,t.depth,left(p.title,512) AS title
    FROM tree t JOIN "Page" p ON p.id=t.id AND p."workspaceId"=${workspaceId}
    ORDER BY t.depth,t."parentId",t.position,t.id
    LIMIT ${limit + 1} OFFSET ${offset}
  `;
  const { items, more } = slice(rows, args);
  return {
    ...(root ? { root: { ...root, title: root.title.slice(0, 512) } } : {}),
    pages: items,
    ...more,
  };
}
