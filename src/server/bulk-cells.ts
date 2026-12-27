import type { Prisma, PropertyType, SharePermission } from "@prisma/client";
import { z } from "zod";
import { canonicalJson } from "@/lib/page-snapshots";
import { batchFields, type CellDelta } from "@/lib/bulk-cells";
import { primaryColumn } from "@/lib/database-primary";
import { validateCell } from "@/lib/cell-validation";
import { normalizeRelationConfig, normalizeRelationPageIds } from "@/lib/relation-config";
import { dateStyles, readStoredDate } from "@/lib/date-draft";
import { sanitizeFileUrl, sanitizeHref } from "@/lib/validation";
import { pageSearchText } from "@/lib/search";

const key = z
  .string()
  .regex(/^[\w.-]{1,128}$/)
  .refine((k) => !Object.hasOwn(Object.prototype, k));
const unique = (list: string[]) => new Set(list).size === list.length;
const text = z.strictObject({ text: z.string().max(100_000) });
const option = z.strictObject({ optionId: z.string().min(1).max(128) });
const specs: Partial<Record<PropertyType, z.ZodType>> = {
  TEXT: text,
  AI_AUTOFILL: text,
  PHONE: text,
  EMAIL: text,
  URL: text.refine((v) => !v.text || !!sanitizeHref(v.text)),
  NUMBER: z.strictObject({ number: z.number().finite() }),
  CHECKBOX: z.strictObject({ checked: z.boolean() }),
  STATUS: option,
  SELECT: option,
  MULTI_SELECT: z.strictObject({ optionIds: z.array(z.string().min(1).max(128)).max(500).refine(unique) }),
  PEOPLE: z.strictObject({ names: z.array(z.string().trim().min(1).max(256)).max(500).refine(unique) }),
  PLACE: z.strictObject({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    label: z.string().max(500).optional(),
  }),
  RELATION: z.strictObject({ pageIds: z.array(key).max(500).refine(unique) }),
  FILES: z.strictObject({
    files: z
      .array(
        z.strictObject({
          url: z.string().max(2000),
          name: z.string().max(500),
          size: z.int().nonnegative().optional(),
          mimeType: z.string().max(255).optional(),
        }),
      )
      .max(100),
  }),
  DATE: z
    .strictObject({
      start: z.string().max(64),
      end: z.string().max(64).optional(),
      timeZone: z.string().max(100).optional(),
      allDay: z.boolean().optional(),
      display: z.enum(dateStyles).optional(),
      reminder: z.string().max(128).optional(),
    })
    .refine((value) => !!readStoredDate(value)),
};
/** A generated value must also leave the previous value restorable by Undo. */
export function restorableCell(type: PropertyType, config: unknown, value: unknown) {
  if (value === null) return true;
  if (!specs[type]?.safeParse(value).success) return false;
  if (type !== "SELECT" && type !== "MULTI_SELECT") return true;
  const list = (config as { options?: unknown } | null)?.options;
  const known = new Set(Array.isArray(list) ? list.map((o) => o?.id) : []);
  const data = value as { optionIds?: string[]; optionId?: string };
  return (data.optionIds ?? [data.optionId]).every(id => known.has(id));
}

export const editCellsRequest = z
  .strictObject({
    propertyId: key,
    changes: z
      .array(z.strictObject({ rowId: key, before: z.json(), after: z.json() }))
      .min(1)
      .max(1000),
  })
  .refine((change) => unique(change.changes.map((v) => v.rowId)));

type Editor = {
  databaseId: string;
  workspaceId: string;
  actor: string;
  canLink: boolean;
  canEdit: (permissions: { level: SharePermission }[]) => boolean;
};
type Tx = Prisma.TransactionClient;
type Problem = { error: string };
const stale = { error: "These values have changed. Refresh and try again." };
const denied = { error: "A selected page is locked or unavailable." };
const asJson = (value: unknown) => value as Prisma.InputJsonValue;
const permissionsFor = (userId: string) => ({ where: { userId }, select: { level: true } }) as const;

/** Validate both ends first. Compute each inverse only once, even when every
 * selected row points at the same page. Never evict an existing single link. */
async function planLinks(tx: Tx, auth: Editor, propertyId: string, config: unknown, changes: CellDelta[]) {
  const column = normalizeRelationConfig(config);
  const target = column.targetDatabaseId;
  if (!target || !auth.canLink || column.inversePropertyId === propertyId) return denied;
  const database = await tx.page.findFirst({
    where: { id: target, workspaceId: auth.workspaceId, type: "DATABASE", locked: false, deletedAt: null },
    select: { permissions: permissionsFor(auth.actor) },
  });
  if (!database || !auth.canEdit(database.permissions)) return denied;
  const backId = column.inversePropertyId;
  const back = backId
    ? await tx.property.findFirst({ where: { id: backId, databasePageId: target, type: "RELATION" } })
    : null;
  const backConfig = normalizeRelationConfig(back?.config);
  if (
    backId &&
    (!back || backConfig.targetDatabaseId !== auth.databaseId || backConfig.inversePropertyId !== propertyId)
  )
    return stale;
  const edges = new Map<string, { add: Set<string>; remove: Set<string> }>();
  for (const { rowId, before, after } of changes) {
    const left = new Set(normalizeRelationPageIds(before, true) ?? []),
      right = new Set(normalizeRelationPageIds(after, true) ?? []);
    if (right.has(rowId) || (!column.multi && right.size > 1)) return { error: "Choose a valid relation." };
    for (const id of new Set([...left, ...right])) {
      if (left.has(id) === right.has(id)) continue;
      const delta = edges.get(id) ?? { add: new Set<string>(), remove: new Set<string>() };
      (right.has(id) ? delta.add : delta.remove).add(rowId);
      edges.set(id, delta);
    }
  }
  if (edges.size > 2000) return { error: "Select fewer related pages." };
  const targets = await tx.page.findMany({
    where: {
      id: { in: [...edges.keys()] },
      workspaceId: auth.workspaceId,
      parentId: target,
      deletedAt: null,
      locked: false,
    },
    select: {
      id: true,
      permissions: permissionsFor(auth.actor),
      propertyValues: { where: { propertyId: backId ?? "" }, select: { value: true } },
    },
  });
  if (targets.length !== edges.size || targets.some((row) => backId && !auth.canEdit(row.permissions)))
    return denied;
  const writes: CellDelta[] = [];
  if (back) {
    for (const row of targets) {
      const { add, remove } = edges.get(row.id)!;
      const before = row.propertyValues[0]?.value ?? null;
      const existing = normalizeRelationPageIds(before, true) ?? [];
      const pageIds = [...new Set([...existing.filter((id) => !remove.has(id)), ...add])];
      if (!backConfig.multi && pageIds.length > 1)
        return { error: "Another page already uses this single relation." };
      const after = { pageIds };
      if (!validateCell(back, after).ok) return { error: "The related property cannot accept this change." };
      writes.push({ rowId: row.id, before, after });
    }
  }
  return { backId, writes };
}

async function writeCells(tx: Tx, propertyId: string, changes: CellDelta[]) {
  const clearing: string[] = [];
  for (const { rowId: pageId, after } of changes) {
    if (after === null) {
      clearing.push(pageId);
      continue;
    }
    const key = { pageId, propertyId },
      value = asJson(after);
    await tx.propertyValue.upsert({
      where: { propertyId_pageId: key },
      create: { ...key, value },
      update: { value },
    });
  }
  if (clearing.length) await tx.propertyValue.deleteMany({ where: { propertyId, pageId: { in: clearing } } });
}

/** Called after workspace authorization, inside one serializable transaction.
 * The same compare-before-write rule applies to Edit, Undo and Redo. */
export async function writeSelectedCells(
  tx: Tx,
  auth: Editor,
  propertyId: string,
  changes: CellDelta[],
): Promise<{ ok: true } | Problem> {
  const { databaseId, workspaceId, actor } = auth;
  const properties = await tx.property.findMany({
    where: { databasePageId: databaseId },
    orderBy: { position: "asc" },
  });
  const field = properties.find((p) => p.id === propertyId);
  // Generated cells can be restored as a group. They pass the same per-row
  // validation and before-value checks as a single-cell undo.
  if (!field || !(batchFields.includes(field.type) || field.type === "AI_AUTOFILL")) return { error: "Choose an editable property." };
  const primary = field.type === "TEXT" && primaryColumn(properties)?.id === propertyId;
  const rows = await tx.page.findMany({
    where: {
      id: { in: changes.map((v) => v.rowId) },
      parentId: databaseId,
      workspaceId,
      deletedAt: null,
      locked: false,
      parent: { type: "DATABASE", workspaceId, deletedAt: null, locked: false },
    },
    select: {
      id: true,
      title: true,
      permissions: permissionsFor(actor),
      propertyValues: { where: { propertyId }, select: { value: true } },
    },
  });
  if (rows.length !== changes.length || rows.some((row) => !auth.canEdit(row.permissions))) return denied;
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const { rowId, before, after } of changes) {
    const row = byId.get(rowId);
    if (
      !row ||
      canonicalJson(primary ? { text: row.title } : (row.propertyValues[0]?.value ?? null)) !==
        canonicalJson(before)
    )
      return stale;
    if (after !== null && !specs[field.type]?.safeParse(after).success)
      return { error: "Invalid " + field.name + " value." };
    if (after && ["STATUS", "SELECT", "MULTI_SELECT"].includes(field.type)) {
      const data = after as { optionIds?: string[]; optionId?: string };
      const list = (field.config as { options?: unknown } | null)?.options;
      const known = new Set(Array.isArray(list) ? list.map((o) => o?.id) : []);
      if ((data.optionIds ?? [data.optionId]).some((id) => !known.has(id)))
        return { error: "Choose an existing option." };
    }
    if (primary && (!after || (after as { text: string }).text.length > 500))
      return { error: "Use titles up to 500 characters." };
    if (
      after &&
      field.type === "FILES" &&
      (after as { files: { url: string }[] }).files.some(
        (file) => !sanitizeFileUrl(file.url)?.startsWith("/api/files/" + workspaceId + "/"),
      )
    )
      return { error: "Use files from this workspace." };
    const valid = validateCell(field, after);
    if (!valid.ok) return { error: valid.errors[0]?.message || "Check the property value." };
  }
  const touched = new Set(changes.map((change) => change.rowId));
  if (field.type === "RELATION") {
    const plan = await planLinks(tx, auth, field.id, field.config, changes);
    if ("error" in plan) return plan;
    if (plan.backId) {
      await writeCells(tx, plan.backId, plan.writes);
      for (const item of plan.writes) touched.add(item.rowId);
    }
  }
  if (primary) {
    const revisions = await tx.page.findMany({
      where: { id: { in: rows.map((r) => r.id) }, workspaceId, parentId: databaseId },
      select: {
        id: true,
        title: true,
        content: true,
        updatedAt: true,
        suggestionSession: { select: { pageId: true } },
      },
    });
    if (revisions.length !== rows.length || revisions.some((r) => r.suggestionSession)) return denied;
    const current = new Map(revisions.map((r) => [r.id, r]));
    for (const { rowId, after } of changes) {
      const old = current.get(rowId)!;
      const title = (after as { text: string }).text;
      await tx.pageVersion.create({
        data: {
          pageId: rowId,
          title: old.title,
          createdById: actor,
          summary: "Edit selected rows",
          ...(old.content == null ? {} : { content: asJson(old.content) }),
        },
      });
      await tx.page.update({
        where: { id: rowId, workspaceId, updatedAt: old.updatedAt, locked: false },
        data: { title, searchText: pageSearchText(title, old.content) },
      });
    }
  }
  await writeCells(tx, propertyId, changes);
  await tx.activity.createMany({
    data: Array.from(touched, (targetId) => ({
      workspaceId,
      actorId: actor,
      action: "row.edited",
      targetType: "page",
      targetId,
    })),
  });
  return { ok: true };
}
