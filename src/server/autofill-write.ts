import type { Prisma, WorkspaceRole } from "@prisma/client";
import { canonicalJson } from "@/lib/page-snapshots";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import { primaryColumn } from "@/lib/database-primary";
import { hasAutofill } from "@/lib/property-autofill";
import { writeSelectedCells, restorableCell } from "./bulk-cells";

const rowFields = {
  id: true,
  title: true,
  content: true,
  updatedAt: true,
  propertyValues: {
    orderBy: { propertyId: "asc" },
    select: {
      propertyId: true,
      updatedAt: true,
      value: true,
      property: {
        select: { name: true, databasePageId: true, type: true, config: true },
      },
    },
  },
} satisfies Prisma.PageSelect;

export const inputSelection = (userId: string) =>
  ({
    ...rowFields,
    workspaceId: true,
    parentId: true,
    locked: true,
    deletedAt: true,
    permissions: { where: { userId }, select: { level: true }, take: 1 },
  }) satisfies Prisma.PageSelect;

type Snapshot = Prisma.PageGetPayload<{ select: typeof rowFields }>;
function snapshot(row: Snapshot) {
  return canonicalJson({
    title: row.title,
    updatedAt: row.updatedAt?.toISOString(),
    content: row.content,
    cells: row.propertyValues.map((item) => [
      item.propertyId,
      item.updatedAt?.toISOString(),
      item.value,
      item.property,
    ]),
  });
}
export type AutofillWrite = {
  actor: string;
  role: WorkspaceRole;
  workspaceId: string;
  databaseId: string;
  sourceId: string;
  targetId: string;
  sourceType: string;
  value: { text: string } | { optionId: string } | { optionIds: string[] };
  promptVersion: Date;
  row: Snapshot;
};

/** Network generation happens outside the transaction. Recheck the complete
 * input, the source prompt, row locks and the target column in the same
 * serializable transaction as the write. Do not replace intervening edits. */
export async function writeAutofill(
  tx: Prisma.TransactionClient,
  plan: AutofillWrite,
) {
  const {
    actor,
    workspaceId,
    databaseId,
    sourceId,
    targetId,
    value,
    role,
    row,
  } = plan;
  const stale = {
    error: "The row or its settings changed. Refresh and run autofill again.",
  };
  const db = await tx.page.findFirst({
    where: {
      id: databaseId,
      workspaceId,
      type: "DATABASE",
      deletedAt: null,
      locked: false,
      workspace: {
        OR: [
          { members: { some: { userId: actor, role } } },
          ...(role === "OWNER" ? [{ ownerId: actor }] : []),
        ],
      },
    },
    select: {
      permissions: { where: { userId: actor }, select: { level: true } },
      properties: {
        orderBy: { position: "asc" },
        select: { id: true, type: true, updatedAt: true, config: true },
      },
    },
  });
  if (!db || !pageCapabilitiesFromRelation(role, db.permissions).edit)
    return stale;
  const source = db.properties.find((field) => field.id === sourceId);
  if (
    !source ||
    source.type !== plan.sourceType ||
    !hasAutofill(source) ||
    source.updatedAt.getTime() !== plan.promptVersion.getTime()
  )
    return stale;
  const target = db.properties.find((field) => field.id === targetId);
  if (
    !target ||
    (sourceId !== targetId &&
      (source.type !== "AI_AUTOFILL" ||
        !(target.type === "TEXT" || target.type === "AI_AUTOFILL")))
  )
    return stale;
  const current = await tx.page.findFirst({
    where: {
      id: row.id,
      workspaceId,
      parentId: databaseId,
      type: "PAGE",
      deletedAt: null,
      locked: false,
    },
    select: rowFields,
  });
  if (!current || snapshot(current) !== snapshot(row)) return stale;
  const primary =
    target.type === "TEXT" && primaryColumn(db.properties)?.id === targetId;
  const before = primary
    ? { text: row.title }
    : (row.propertyValues.find((entry) => entry.propertyId === targetId)
        ?.value ?? null);
  if (!restorableCell(target.type, target.config, before))
    return {
      error:
        "The current value cannot be restored. Check the cell before filling.",
    };
  const change = { rowId: row.id, before, after: value };
  if (canonicalJson(before) === canonicalJson(change.after))
    return { ok: true } as const;
  const result = await writeSelectedCells(
    tx,
    {
      databaseId,
      workspaceId,
      actor,
      canLink: false,
      canEdit: (permissions) =>
        pageCapabilitiesFromRelation(role, permissions).edit,
    },
    targetId,
    [change],
  );
  if ("error" in result) return result;
  return { ok: true, change } as const;
}
