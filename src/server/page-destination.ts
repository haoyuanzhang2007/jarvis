import type { Prisma, WorkspaceRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { canEditContent } from "@/lib/permissions";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";

export type DestinationActor = {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
};

/** One permission and location check for pickers whose values can outlive
 * their targets. A stale or foreign selection must not silently become root. */
export async function canFileIn(
  actor: DestinationActor,
  id: string,
  kind: "PAGE" | "DATABASE",
  db: Pick<Prisma.TransactionClient, "page"> = prisma,
) {
  if (
    typeof id !== "string" ||
    !id.trim() ||
    id.length > 120 ||
    !canEditContent(actor.role)
  )
    return false;
  const target = await db.page.findFirst({
    where: {
      id,
      workspaceId: actor.workspaceId,
      type: kind,
      deletedAt: null,
      isArchived: false,
      locked: false,
    },
    select: {
      permissions: {
        where: { userId: actor.userId },
        select: { level: true },
        take: 1,
      },
    },
  });
  return (
    !!target &&
    pageCapabilitiesFromRelation(actor.role, target.permissions).edit
  );
}
