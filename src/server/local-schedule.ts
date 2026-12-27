import type { Prisma } from "@prisma/client";

type Clock = Pick<Prisma.TransactionClient, "template" | "pageReminder">;
type Owner = { workspaceId: string; userId: string };

export function scheduledTemplates({ workspaceId, userId }: Owner) {
  return {
    createdById: userId,
    recurrence: { not: null },
    paused: false,
    databasePage: { workspaceId, type: "DATABASE", deletedAt: null, isArchived: false },
    config: { path: ["localScheduleBy"], equals: userId },
  } satisfies Prisma.TemplateWhereInput;
}

export function pendingReminders({ workspaceId, userId }: Owner) {
  return {
    userId,
    deliveredAt: null,
    page: { workspaceId, deletedAt: null, isArchived: false },
  } satisfies Prisma.PageReminderWhereInput;
}

export async function nextTemplateAt(db: Pick<Clock, "template">, owner: Owner) {
  const row = await db.template.findFirst({
    where: { ...scheduledTemplates(owner), nextRunAt: { not: null } },
    orderBy: { nextRunAt: "asc" },
    select: { nextRunAt: true },
  });
  return row?.nextRunAt?.getTime() ?? null;
}

export async function nextReminderAt(db: Pick<Clock, "pageReminder">, owner: Owner) {
  const row = await db.pageReminder.findFirst({
    where: pendingReminders(owner),
    orderBy: { dueAt: "asc" },
    select: { dueAt: true },
  });
  return row?.dueAt.getTime() ?? null;
}

/** Only the local owner's layout needs this timestamp. Read the two indexed
 * dates without loading documents, delivering notices or running a schedule. */
export async function nextLocalWakeAt(db: Clock, owner: Owner) {
  const [task, reminder] = await Promise.all([
    nextTemplateAt(db, owner),
    nextReminderAt(db, owner),
  ]);
  if (task === null) return reminder;
  if (reminder === null) return task;
  return Math.min(task, reminder);
}
