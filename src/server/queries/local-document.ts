import type { Directory, Part } from "@/lib/document-directory";
import { prisma } from "@/lib/db";
import type { getPageDetail, TeamspaceView } from "./workspaces";

type Detail = NonNullable<Awaited<ReturnType<typeof getPageDetail>>>;
type Snapshot = Omit<Detail, "shareLinks" | "comments"> & {
  directory: Directory | null;
  following: boolean;
  parentDatabase: boolean;
  userWorkspaces: { id: string; name: string; slug: string }[];
  members: { id: string; name: string }[];
  teamspaces: TeamspaceView[];
  hasCreation: boolean;
  breadcrumbTrail: { id: string; title: string }[];
};

// Only called after workspaceRequest verifies an unrestricted local owner.
// The embedded database serializes individual Prisma relation reads. Project
// the small fields used by the editor in one snapshot. Do not read share
// tokens, version bodies, other documents or the full database directory.
// A miss (including a discussion or a database) uses the ordinary route.
export async function localOwnerDocument(workspaceId: string, pageId: string, userId: string) {
  const [row] = await prisma.$queryRaw<Snapshot[]>`
    SELECT p.id, p."workspaceId", p."teamspaceId", p."parentId", p.type::text AS type,
      p.title, CASE WHEN first.body IS NULL THEN p.content
        ELSE idx.root || jsonb_build_object('content', first.body) END AS content,
      CASE WHEN first.body IS NOT NULL THEN json_build_object(
        'revision', idx.revision::text, 'count', idx."blockCount", 'slots', idx.directory
      ) END AS directory, p."createdAt", p."updatedAt", p."deletedAt", p.icon, p."coverUrl",
      p.font, p."lineSpacing", p."fullWidth", p."smallText", p."isFavorite", p.locked, p."schemaLocked",
      json_build_object('id', author.id, 'name', author.name) AS "createdBy",
      (SELECT coalesce(json_agg(vrow), '[]') FROM (
         SELECT v.id, v."createdById", v.summary, v.origin FROM "PageVersion" v
         WHERE v."pageId" = p.id ORDER BY v."createdAt" DESC, v.id DESC LIMIT 1
       ) vrow) AS versions,
      (SELECT json_build_object('pageId', s."pageId")
         FROM "PageSuggestionSession" s WHERE s."pageId" = p.id) AS "suggestionSession",
      EXISTS (SELECT 1 FROM "PageFollow" f WHERE f."pageId" = p.id AND f."userId" = w."ownerId") AS following,
      ancestry.trail AS "breadcrumbTrail", ancestry."parentDatabase",
      EXISTS (SELECT 1 FROM "AgentChange" c WHERE c."pageId" = p.id AND c.tool = 'create_page') AS "hasCreation",
      (SELECT coalesce(json_agg(json_build_object('id', t.id, 'name', t.name, 'icon', t.icon)
             ORDER BY t."createdAt"), '[]') FROM "Teamspace" t WHERE t."workspaceId" = w.id) AS teamspaces,
      (SELECT coalesce(json_agg(json_build_object('id', u.id, 'name', u.name)
             ORDER BY m."createdAt"), '[]') FROM "WorkspaceMember" m JOIN "User" u ON u.id = m."userId"
             WHERE m."workspaceId" = w.id) AS members,
      (SELECT coalesce(json_agg(json_build_object('id', other.id, 'name', other.name, 'slug', other.slug)
             ORDER BY other."createdAt"), '[]') FROM "Workspace" other WHERE other.id <> w.id AND
             (other."ownerId" = w."ownerId" OR EXISTS (SELECT 1 FROM "WorkspaceMember" om
               WHERE om."workspaceId" = other.id AND om."userId" = w."ownerId"))) AS "userWorkspaces"
    FROM "Page" p JOIN "Workspace" w ON w.id = p."workspaceId"
      LEFT JOIN "DocumentIndex" idx ON idx."pageId" = p.id
      LEFT JOIN "DocumentPart" first ON first."pageId" = p.id AND first.part = 0 AND idx."pageId" IS NOT NULL
        -- If at least half the directory already consists of complete rich
        -- blocks, the few paragraphs between them make poor virtual runs.
        -- Stream one bounded snapshot instead of moving the viewport each
        -- time a one-line estimate is replaced. Keep large or mostly plain
        -- documents on the indexed route, without scanning a large tail.
        AND CASE
          WHEN idx."blockCount" > 1024 OR pg_column_size(p.content) > 524288 THEN TRUE
          WHEN (SELECT count(*) FROM jsonb_array_elements(idx.directory) slot
                WHERE jsonb_typeof(slot) = 'object') * 2 < jsonb_array_length(idx.directory) THEN TRUE
          ELSE octet_length(p.content::text) > 524288
        END
      JOIN "User" author ON author.id = p."createdById"
      -- Resolve both the immediate parent type and the path using the same
      -- ancestor rows. Keep the visibility, cycle and depth limits of getAncestorTrail.
      CROSS JOIN LATERAL (
        WITH RECURSIVE ancestors AS (
          SELECT a.id, a.title, a."parentId", a.type, 1 AS depth, ARRAY[p.id, a.id] AS seen
          FROM "Page" a WHERE a.id = p."parentId" AND a.id <> p.id
            AND a."workspaceId" = p."workspaceId" AND a."deletedAt" IS NULL
          UNION ALL
          SELECT a.id, a.title, a."parentId", a.type, prev.depth + 1, prev.seen || a.id
          FROM ancestors prev
          -- One unique parent per hop. Keep it a bounded index probe even
          -- before a newly imported workspace has planner statistics.
          CROSS JOIN LATERAL (
            SELECT item.id, item.title, item."parentId", item.type
            FROM "Page" item WHERE item.id = prev."parentId"
              AND item."workspaceId" = p."workspaceId" AND item."deletedAt" IS NULL
            LIMIT 1
          ) a
          WHERE prev.depth < 50 AND NOT (a.id = ANY(prev.seen))
        )
        SELECT coalesce(json_agg(json_build_object('id', id, 'title', title) ORDER BY depth DESC), '[]') AS trail,
          coalesce(bool_or(depth = 1 AND type = 'DATABASE'), false) AS "parentDatabase"
        FROM ancestors
      ) ancestry
    WHERE w.id = ${workspaceId} AND w."ownerId" = ${userId} AND p.id = ${pageId}
      AND p.type = 'PAGE' AND p."deletedAt" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId" = w.id
                      AND m."userId" = w."ownerId" AND m.role <> 'OWNER')
      AND NOT EXISTS (SELECT 1 FROM "Comment" c WHERE c."pageId" = p.id)
  `;
  if (!row) return null;
  const { directory, following, parentDatabase, userWorkspaces, members, teamspaces, hasCreation, breadcrumbTrail, ...page } = row;
  return {
    page: { ...page, comments: [], shareLinks: [] } satisfies Detail,
    directory, following, parentDatabase, userWorkspaces, members, teamspaces, hasCreation, breadcrumbTrail,
  };
}

// Recheck ownership, page visibility and the exact projection revision in
// the same statement as the range scan. A revision is not an access token.
export async function localDocumentParts(workspaceId: string, pageId: string, userId: string,
  revision: string, first: number, count: number) {
  return prisma.$queryRaw<Part[]>`
    SELECT d.part, d.body
    FROM "DocumentPart" d JOIN "DocumentIndex" i ON i."pageId" = d."pageId"
      JOIN "Page" p ON p.id = i."pageId" JOIN "Workspace" w ON w.id = p."workspaceId"
    WHERE d."pageId" = ${pageId} AND w.id = ${workspaceId} AND w."ownerId" = ${userId}
      AND i.revision::text = ${revision} AND p.type = 'PAGE' AND p."deletedAt" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId" = w.id
                      AND m."userId" = w."ownerId" AND m.role <> 'OWNER')
      AND NOT EXISTS (SELECT 1 FROM "Comment" c WHERE c."pageId" = p.id)
      AND d.part >= ${first} AND d.part < ${first + count} ORDER BY d.part
  `;
}
