import type { Prisma, SharePermission } from "@prisma/client";
import { z } from "zod";
import { newSelection, sameIds, selectedIds, type BoardChange } from "@/lib/board-move";
import { normalizeViewConfig } from "@/lib/database-query";

const key = z.string().regex(/^[\w-]{1,128}$/).refine(id => !Object.hasOwn(Object.prototype, id));
const ids = (limit: number) => z.array(key).max(limit).refine(list => new Set(list).size === list.length);
export const boardChange = z.object({
  rowId: key,
  fields: z.array(z.object({
    propertyId: key, multiple: z.boolean(), before: ids(500), after: ids(500),
  }).strict()).max(2),
  order: z.object({ before: ids(10_000), after: ids(10_000) }).strict().optional(),
}).strict().refine(move => !!(move.fields.length || move.order) &&
  new Set(move.fields.map(f => f.propertyId)).size === move.fields.length);

const conflict = { error: "This board changed. Refresh and try the move again." };
type Authorization = {
  actor: string; databaseId: string; workspaceId: string;
  editRow: (permissions: { level: SharePermission }[]) => boolean;
};

/** Validate both axes and the previous order before writing anything.
 * Undo uses the same checks with the pairs reversed. */
export async function writeBoardMove(
  tx: Prisma.TransactionClient, auth: Authorization, viewId: string, change: BoardChange,
): Promise<{ ok: true } | { error: string }> {
  const { actor, databaseId, workspaceId } = auth;
  const view = await tx.databaseView.findFirst({
    where: { id: viewId, databasePageId: databaseId, type: "BOARD",
      databasePage: { workspaceId, deletedAt: null, locked: false } },
    select: { config: true, databasePage: { select: { schemaLocked: true } } },
  });
  if (!view) return { error: "Board not available." };
  const config = normalizeViewConfig(view.config);
  const row = await tx.page.findFirst({
    where: { id: change.rowId, workspaceId, parentId: databaseId, deletedAt: null, locked: false },
    select: {
      permissions: { where: { userId: actor }, select: { level: true } },
      propertyValues: { where: { propertyId: { in: change.fields.map(f => f.propertyId) } },
        select: { propertyId: true, value: true } },
    },
  });
  if (!row || !auth.editRow(row.permissions)) return { error: "Card not available." };
  if (change.order) {
    if (view.databasePage.schemaLocked || config.sorts?.length ||
        !sameIds(config.itemOrder ?? [], change.order.before)) return conflict;
    const known = new Set(change.order.before);
    const added = change.order.after.filter(id => !known.has(id));
    if (added.length && await tx.page.count({
      where: { id: { in: added }, parentId: databaseId, workspaceId },
    }) !== added.length) return conflict;
  }
  if (change.fields.length) {
    const axes = await tx.property.findMany({
      where: { databasePageId: databaseId, type: { in: ["STATUS", "SELECT", "MULTI_SELECT"] } },
      select: { id: true, type: true, config: true }, orderBy: [{ position: "asc" }, { id: "asc" }],
    });
    const group = config.groupByPropertyId ?? axes.find(p => p.type !== "MULTI_SELECT")?.id ?? axes[0]?.id;
    for (const field of change.fields) {
      const axis = axes.find(p => p.id === field.propertyId);
      const shape = axis?.config as { primary?: boolean; options?: { id: string }[] } | null;
      if (!axis || shape?.primary || ![group, config.laneBy].includes(axis.id) ||
          field.multiple !== (axis.type === "MULTI_SELECT") ||
          (!field.multiple && field.after.length > 1)) return conflict;
      const previous = row.propertyValues.find(p => p.propertyId === axis.id)?.value;
      const options = new Set(Array.isArray(shape?.options) ? shape.options.map(o => o?.id) : []);
      if (!sameIds(selectedIds(previous), field.before) || field.after.some(id => !options.has(id))) return conflict;
    }
  }
  for (const field of change.fields) {
    const where = { propertyId: field.propertyId, pageId: change.rowId };
    const selected = newSelection(field);
    if (selected) {
      const value = selected as Prisma.InputJsonValue;
      await tx.propertyValue.upsert({
        where: { propertyId_pageId: where }, create: { ...where, value }, update: { value },
      });
    } else await tx.propertyValue.deleteMany({ where });
  }
  if (change.order) {
    const next = { ...(view.config as Record<string, unknown> | null) };
    if (change.order.after.length) next.itemOrder = change.order.after;
    else delete next.itemOrder;
    await tx.databaseView.update({ where: { id: viewId }, data: { config: next as Prisma.InputJsonValue } });
  }
  return { ok: true };
}
