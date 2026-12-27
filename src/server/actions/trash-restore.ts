"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canEditContent, getWorkspaceAccess } from "@/lib/permissions";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import { recoveryGroups } from "@/lib/trash-recovery";

const id = z.string().min(1).max(200);
const receipt = z.object({
  restoredAt: z.number().int(),
  groups: z.array(z.object({ deletedAt: z.number().int(), ids: z.array(id).nonempty() })).nonempty(),
});
const denied = "You do not have permission to restore this page.";
const changed = "The page or its subpages changed. Refresh Trash and try again.";
const stale = "The restored pages have changed. Undo is no longer available.";
class Conflict extends Error {}

function recoveryError(error: unknown, fallback: string) {
  if (error instanceof Conflict) return error.message;
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return fallback;
  return "Could not update Trash. Try again.";
}

/** Restore a selected branch in one transaction. Restoring each ancestor in
 * turn would also resurrect siblings and then try to restore the leaf twice. */
export async function restoreTrashSelection(workspaceId: string, pageId: string): Promise<{ok: true;activityId:string}|{error:string}> {
  const user = await requireUser();
  if (!id.safeParse(workspaceId).success || !id.safeParse(pageId).success) return { error: denied };
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access || !canEditContent(access.role)) return { error: denied };
  try {
    const result = await prisma.$transaction(async tx => {
      const nodes = await tx.page.findMany({
        where: { workspaceId, deletedAt: { not: null } },
        select: {
          id: true, parentId: true, deletedAt: true,
          permissions: { where: { userId: user.id }, select: { level: true }, take: 1 },
        },
      });
      const groups = recoveryGroups(nodes, pageId);
      if (!groups.length) throw new Conflict(changed);
      const ids = new Set(groups.flatMap(group => group.ids));
      if (nodes.some(row => ids.has(row.id) && !pageCapabilitiesFromRelation(access.role, row.permissions).edit)) {
        throw new Conflict(denied);
      }
      const now = new Date();
      const updated = await tx.page.updateMany({
        where: { workspaceId, id: { in: [...ids] }, deletedAt: { not: null } },
        data: { deletedAt: null, isArchived: false, updatedAt: now },
      });
      if (updated.count !== ids.size) throw new Conflict(changed);
      // Keep the rollback set on the server. A caller can supply only the
      // activity ID. It cannot pick other pages or invent deletion dates.
      return tx.activity.create({
        data: {
          workspaceId, actorId: user.id, targetType: "page", targetId: pageId, action: "page.restored",
          meta: { restoredAt: now.getTime(), groups },
        },
        select: { id: true },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    revalidatePath("/w", "layout");
    return { ok: true as const, activityId: result.id };
  } catch (error) {
    return { error: recoveryError(error, changed) };
  }
}

/** Undo can only re-archive unmodified pages from this user's recent
 * restoration. Refuse if any newly attached page would be hidden. */
export async function undoTrashRestore(workspaceId: string, activityId: string): Promise<{ok: true}|{error:string}> {
  const user = await requireUser();
  if (!id.safeParse(workspaceId).success || !id.safeParse(activityId).success) return { error: denied };
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access || !canEditContent(access.role)) return { error: denied };
  try {
    await prisma.$transaction(async tx => {
      const activity = await tx.activity.findFirst({
        where: { id: activityId, workspaceId, actorId: user.id, action: "page.restored", targetType: "page" },
        select: { meta: true, targetId: true },
      });
      const parsed = receipt.safeParse(activity?.meta);
      if (!activity || !parsed.success) throw new Conflict(stale);
      const age = Date.now() - parsed.data.restoredAt;
      if (age < 0 || age > 60_000) throw new Conflict(stale);
      const { groups, restoredAt } = parsed.data;
      const ids = groups.flatMap(group => group.ids);
      const current = await tx.page.findMany({
        where: { workspaceId, deletedAt: null, OR: [{ id: { in: ids } }, { parentId: { in: ids } }] },
        select: { id: true, updatedAt: true, permissions: {
          where: { userId: user.id }, select: { level: true }, take: 1,
        } },
      });
      const expected = new Set(ids);
      if (current.length !== ids.length || current.some(row =>
        !expected.has(row.id) || row.updatedAt.getTime() !== restoredAt ||
        !pageCapabilitiesFromRelation(access.role, row.permissions).edit)) throw new Conflict(stale);
      for (const group of groups) {
        const saved = await tx.page.updateMany({
          where: { workspaceId, id: { in: group.ids }, deletedAt: null, updatedAt: new Date(restoredAt) },
          data: { deletedAt: new Date(group.deletedAt), isArchived: true },
        });
        if (saved.count !== group.ids.length) throw new Conflict(stale);
      }
      await tx.activity.create({
        data: { workspaceId, actorId: user.id, action: "page.archived", targetType: "page", targetId: activity.targetId },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    revalidatePath("/w", "layout");
    return { ok: true as const };
  } catch (error) {
    return { error: recoveryError(error, stale) };
  }
}
