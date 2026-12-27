import type { Prisma, SharePermission } from "@prisma/client";
import { z } from "zod";
import { dateEqual, updatedDateValue, type DateEdit } from "@/lib/calendar-schedule";
import { dateStyles, readStoredDate } from "@/lib/date-draft";

const key = z.string().regex(/^[\w-]{1,128}$/).refine(id => !Object.hasOwn(Object.prototype, id));
const date = z.object({
  start: z.string().max(64), end: z.string().max(64).optional(),
  allDay: z.boolean().optional(), timeZone: z.string().max(100).optional(), display: z.enum(dateStyles).optional(),
}).strict().refine(value => !!readStoredDate(value)).transform(value => readStoredDate(value)!).nullable();
export const scheduleRequest = z.object({
  rowId: key,
  changes: z.array(z.object({ propertyId: key, before: date, after: date }).strict()).min(1).max(2),
}).strict().refine(({changes}) => new Set(changes.map(change => change.propertyId)).size === changes.length);

type Editor = {
  actor: string; databaseId: string; workspaceId: string;
  editRow: (permissions: { level: SharePermission }[]) => boolean;
};

const stale = { error: "The dates have changed. Refresh and try again." };

/** The end of a timeline may live in a second column. Check both old
 * values before writing either one. Undo uses the same checks in reverse. */
export async function rescheduleRow(
  tx: Prisma.TransactionClient, auth: Editor, rowId: string, changes: DateEdit[],
): Promise<{ ok: true } | { error: string }> {
  const { workspaceId, databaseId, actor } = auth;
  const ids = changes.map(change => change.propertyId);
  const row = await tx.page.findFirst({
    where: {
      id: rowId, parentId: databaseId, workspaceId, deletedAt: null, locked: false,
      parent: { workspaceId, type: "DATABASE", deletedAt: null, locked: false },
    },
    select: {
      permissions: { where: { userId: actor }, select: { level: true } },
      propertyValues: { where: { propertyId: { in: ids } }, select: { propertyId: true, value: true } },
    },
  });
  if (!row || !auth.editRow(row.permissions)) return { error: "Page not available." };
  const fields = await tx.property.findMany({
    where: { id: { in: ids }, databasePageId: databaseId, type: "DATE" }, select: { config: true },
  });
  if (fields.length !== ids.length || fields.some(p => (p.config as {primary?: boolean} | null)?.primary)) return stale;
  const values = new Map(row.propertyValues.map(cell => [cell.propertyId, cell.value]));
  for (const {propertyId, before} of changes) {
    const value = values.get(propertyId);
    const parsed = readStoredDate(value);
    if ((!parsed && value != null && value !== "") || !dateEqual(parsed, before)) return stale;
  }
  for (const {propertyId, before, after} of changes) {
    if (dateEqual(before, after)) continue;
    const where = { pageId: rowId, propertyId };
    if (after) {
      const value = updatedDateValue(values.get(propertyId), after) as Prisma.InputJsonValue;
      await tx.propertyValue.upsert({
        where: { propertyId_pageId: where }, create: { ...where, value }, update: { value },
      });
    } else {
      await tx.propertyValue.deleteMany({ where });
    }
  }
  return { ok: true };
}
