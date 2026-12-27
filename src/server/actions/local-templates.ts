"use server";

import { scheduledTemplates, nextTemplateAt } from "@/server/local-schedule";
import { deliverReminders } from "@/server/page-reminders";
import { Prisma } from "@prisma/client";
import { headers } from "next/headers";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { localMode, localRequest } from "@/lib/local-mode";
import { getWorkspaceAccess } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { advanceTemplateSchedule, normalizeTemplateRecurrence, templateAnchorFromConfig } from "@/lib/template-schedule";
import { materializeTemplateRow } from "@/server/template-materialization";

/** Check only explicitly enabled personal schedules. A closed app catches up
 * once per template on next open, without replaying every missed day. */
export async function runLocalTemplates(workspaceId: string, includeInbox = false) {
  const idle = { changed: false, next: null as number | null };
  if (!localMode() || !localRequest(await headers()) || !workspaceId || typeof workspaceId !== "string") return idle;
  const user = await requireUser();
  if ((await getWorkspaceAccess(user.id,workspaceId))?.role !== "OWNER") return idle;
  const now = new Date();
  const tasks=await runDueTemplates(workspaceId,user,now);
  if (includeInbox !== true) return tasks;
  const inbox=await prisma.$transaction(tx=>deliverReminders(tx,{userId:user.id,workspaceId,locale:user.locale || "en"},now));
  const next=Math.min(inbox.next ?? Infinity,tasks.next ?? Infinity);
  return {changed:tasks.changed||inbox.changed,next:Number.isFinite(next)?next:null,inbox:inbox.changed};
}

async function runDueTemplates(workspaceId:string,user:Awaited<ReturnType<typeof requireUser>>,now:Date) {
  const idle = { changed: false, next: null as number | null };
  const owner = {workspaceId, userId:user.id};
  const scope = scheduledTemplates(owner);
  const next = () => nextTemplateAt(prisma, owner);
  const first = await next();
  if (first === null || first > now.getTime()) return { ...idle, next:first };

  const due = await prisma.template.findMany({
    where:{...scope, nextRunAt:{lte:now}}, take:32, orderBy:[{nextRunAt:"asc"},{id:"asc"}],
  });
  let changed = false;
  let failed = false;
  for (const template of due) {
    const scheduledFor = template.nextRunAt;
    const cadence = normalizeTemplateRecurrence(template.recurrence);
    if (!cadence || !scheduledFor || template.paused || scheduledFor>now) { failed=true; continue; }
    const nextRunAt = advanceTemplateSchedule(cadence, scheduledFor, templateAnchorFromConfig(template.config), now);
    try {
      const result = await materializeTemplateRow({
        template, database:{id:template.databasePageId,workspaceId}, actorId:user.id,
        actorName:user.name, now, occurrence:{ scheduledFor, nextRunAt, localOwner:user.id },
      });
      if (result.status === "duplicate") {
        // A rewind may point to an occurrence already claimed by the hosted scheduler.
        await prisma.template.updateMany({
          where:{...scope, id:template.id, nextRunAt:scheduledFor, config:{equals:template.config ?? Prisma.AnyNull}},
          data:{nextRunAt},
        });
      } else if (result.status === "created") {
        changed=true;
        await logActivity({
          workspaceId, actorId:null, action:"page.created", targetType:"page", targetId:result.pageId,
          meta:{ source:"template-schedule", templateId:template.id, scheduledFor:scheduledFor.toISOString(),
            attributedTo:user.id, occurrenceKey:result.occurrenceKey },
        });
      }
    } catch {
      // A malformed template should not block the others or spin in a tight loop.
      failed=true;
    }
  }
  const upcoming = await next();
  return { changed, next:failed && upcoming !== null ? Math.max(Date.now()+60_000,upcoming) : upcoming };
}
