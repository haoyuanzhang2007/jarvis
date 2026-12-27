import { prisma } from "@/lib/db";
import type { getPageDetail, TeamspaceView } from "./workspaces";

type Detail = NonNullable<Awaited<ReturnType<typeof getPageDetail>>>;
type Snapshot = Omit<Detail, "shareLinks" | "comments"> & {
  following: boolean;
  parentDatabase: boolean;
  userWorkspaces: { id: string; name: string; slug: string }[];
  members: { id: string; name: string }[];
  teamspaces: TeamspaceView[];
  hasCreation: boolean;
};

// Only called after workspaceRequest verifies an unrestricted local owner.
// The embedded database serializes individual Prisma relation reads. Project
// the small fields used by the editor in one snapshot. Do not read share
// tokens, version bodies, other documents or the full database directory.
// A miss (including a discussion or a database) uses the ordinary route.
export async function localOwnerDocument(workspaceId: string, pageId: string, userId: string) {
  const [row] = await prisma.$queryRaw<Snapshot[]>`
    SELECT p.id, p."workspaceId", p."teamspaceId", p."parentId", p.type::text AS type,
      p.title, p.content, p."createdAt", p."updatedAt", p."deletedAt", p.icon, p."coverUrl",
      p.font, p."lineSpacing", p."fullWidth", p."smallText", p."isFavorite", p.locked, p."schemaLocked",
      json_build_object('id', author.id, 'name', author.name) AS "createdBy",
      (SELECT coalesce(json_agg(revision), '[]') FROM (
         SELECT v.id, v."createdById", v.summary, v.origin FROM "PageVersion" v
         WHERE v."pageId" = p.id ORDER BY v."createdAt" DESC, v.id DESC LIMIT 1
       ) revision) AS versions,
      (SELECT json_build_object('pageId', s."pageId")
         FROM "PageSuggestionSession" s WHERE s."pageId" = p.id) AS "suggestionSession",
      EXISTS (SELECT 1 FROM "PageFollow" f WHERE f."pageId" = p.id AND f."userId" = w."ownerId") AS following,
      EXISTS (SELECT 1 FROM "Page" parent WHERE parent.id = p."parentId" AND parent."workspaceId" = w.id
              AND parent.type = 'DATABASE' AND parent."deletedAt" IS NULL) AS "parentDatabase",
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
      JOIN "User" author ON author.id = p."createdById"
    WHERE w.id = ${workspaceId} AND w."ownerId" = ${userId} AND p.id = ${pageId}
      AND p.type = 'PAGE' AND p."deletedAt" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId" = w.id
                      AND m."userId" = w."ownerId" AND m.role <> 'OWNER')
      AND NOT EXISTS (SELECT 1 FROM "Comment" c WHERE c."pageId" = p.id)
  `;
  if (!row) return null;
  const { following, parentDatabase, userWorkspaces, members, teamspaces, hasCreation, ...page } = row;
  return {
    page: { ...page, comments: [], shareLinks: [] } satisfies Detail,
    following, parentDatabase, userWorkspaces, members, teamspaces, hasCreation,
  };
}
