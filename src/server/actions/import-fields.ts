"use server";

import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getWorkspaceAccess } from "@/lib/permissions";
import { isCoercible } from "@/lib/csv-value-coercion";
import type { DestinationField } from "@/lib/import-tables";
import { canFileIn } from "@/server/page-destination";

export async function importFields(
  workspaceId: string,
  databaseId: string,
): Promise<DestinationField[]> {
  if (
    typeof workspaceId !== "string" ||
    !workspaceId ||
    workspaceId.length > 120 ||
    typeof databaseId !== "string"
  )
    return [];
  const user = await getCurrentUser();
  if (!user) return [];
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (
    !access ||
    !(await canFileIn(
      { workspaceId, userId: user.id, role: access.role },
      databaseId,
      "DATABASE",
    ))
  )
    return [];
  const fields = await prisma.property.findMany({
    where: {
      databasePageId: databaseId,
      databasePage: { workspaceId, deletedAt: null, locked: false },
    },
    select: { id: true, name: true, type: true, config: true },
    orderBy: { position: "asc" },
  });
  return fields
    .filter((field) => isCoercible(field.type))
    .map(({ id, name, type, config }) => ({
      id,
      name,
      type,
      primary: (config as { primary?: boolean } | null)?.primary === true,
    }));
}
