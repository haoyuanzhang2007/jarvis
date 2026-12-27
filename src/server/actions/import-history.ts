"use server";

import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canEditContent, getWorkspaceAccess } from "@/lib/permissions";
import type { ImportRecord } from "@/lib/document-import";

export async function importHistory(
  workspaceId: string,
): Promise<ImportRecord[]> {
  const user = await getCurrentUser();
  if (
    !user ||
    typeof workspaceId !== "string" ||
    !workspaceId ||
    workspaceId.length > 120
  )
    return [];
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access || !canEditContent(access.role)) return [];
  const rows = await prisma.activity.findMany({
    where: {
      workspaceId,
      actorId: user.id,
      action: "page.imported",
      targetType: "page",
    },
    select: { id: true, createdAt: true, targetId: true, meta: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 100,
  });
  return rows.flatMap(({ id, createdAt, targetId, meta }) => {
    if (!targetId || !meta || typeof meta !== "object" || Array.isArray(meta))
      return [];
    const { source, count } = meta;
    if (typeof source !== "string" || !/^[a-z]{2,20}$/.test(source)) return [];
    return [
      {
        id,
        targetId,
        source,
        count: typeof count === "number" ? count : 1,
        createdAt: createdAt.toISOString(),
      },
    ];
  });
}
