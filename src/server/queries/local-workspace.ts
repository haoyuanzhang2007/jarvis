import { prisma } from "@/lib/db";
import type { getFavorites, PageTreeNode } from "./workspaces";

type NavigationRow = [
  id: string, title: string, parentId: string | null, position: number,
  icon: string | null, coverUrl: string | null, teamspaceId: string | null,
  type: PageTreeNode["type"], isFavorite: boolean, edited: number,
  views: PageTreeNode["views"],
];
type Navigation = {
  shelfId: string | null;
  pages: NavigationRow[];
  favorites: Awaited<ReturnType<typeof getFavorites>>;
};

/**
 * Desktop owner only. The usual Prisma relation query for views sends all
 * page ids back over the embedded socket, including every database record.
 * Return a projection of the live tree and the viewer's favorites from one
 * snapshot with a constant number of parameters. Never select page bodies,
 * the search mirror or view configurations.
 */
export async function localOwnerNavigation({ workspaceId, userId }: {
  workspaceId: string; userId: string;
}) {
  const [result] = await prisma.$queryRaw<Navigation[]>`
    WITH pages AS MATERIALIZED (
      SELECT p.id, p.title, p."parentId", p.position, p.icon, p."coverUrl",
        p."teamspaceId", p.type, p."isFavorite", p."updatedAt", p."createdAt", p."isArchived"
      FROM "Page" p JOIN "Workspace" w ON w.id = p."workspaceId"
      WHERE p."workspaceId" = ${workspaceId} AND p."deletedAt" IS NULL
        AND w."ownerId" = ${userId}
        AND NOT EXISTS (SELECT 1 FROM "WorkspaceMember" m
          WHERE m."workspaceId" = w.id AND m."userId" = w."ownerId" AND m.role <> 'OWNER')
    ), views AS (
      SELECT v."databasePageId", json_agg(json_build_object('id', v.id, 'name', v.name)
        ORDER BY v.position, v.id) AS names
      FROM "DatabaseView" v JOIN pages p ON p.id = v."databasePageId"
      GROUP BY v."databasePageId"
    )
    SELECT (SELECT d.id FROM pages d WHERE d.type='DATABASE' AND NOT d."isArchived"
      AND EXISTS (SELECT 1 FROM "Property" prop WHERE prop."databasePageId"=d.id
        AND prop.config->>'jarvisShelf'='title')
      ORDER BY d."createdAt",d.id LIMIT 1) AS "shelfId",
    coalesce(json_agg(json_build_array(
      p.id, p.title, p."parentId", p.position, p.icon, p."coverUrl", p."teamspaceId",
      p.type, p."isFavorite", extract(epoch FROM p."updatedAt") * 1000, coalesce(v.names, '[]')
    ) ORDER BY p.position, p."createdAt", p.id), '[]') AS pages,
    (SELECT coalesce(json_agg(json_build_object('page', json_build_object(
      'id', p.id, 'title', p.title, 'icon', p.icon, 'type', p.type
    )) ORDER BY f.id), '[]')
    FROM "Favorite" f JOIN pages p ON p.id = f."pageId" WHERE f."userId" = ${userId}) AS favorites
    FROM pages p LEFT JOIN views v ON v."databasePageId" = p.id
  `;
  const tree = result.pages.map(([
    id, title, parentId, position, icon, coverUrl, teamspaceId, type, isFavorite, edited, views,
  ]): PageTreeNode => ({
    id, title, parentId, position, icon, coverUrl, teamspaceId, type, isFavorite,
    updatedAt: new Date(edited), views,
    ...(id === result.shelfId && { isShelf: true as const }),
  }));
  return [tree, result.favorites] as const;
}
