import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import { validDay } from "@/lib/date-draft";
import {
  TASK_SOURCE_LIMIT,
  TASK_STATES,
  bindTaskSource,
  bindTaskSources,
  optionFor,
  optionValue,
  ownerAliases,
  suggestedTaskSources,
  taskEntry,
  taskField,
  taskStatusField,
  type TaskBinding,
  type TaskSnapshot,
} from "@/lib/my-tasks";

export type TaskActor = { workspaceId: string; userId: string };
type Tx = Prisma.TransactionClient;
const key = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/);
const binding = z
  .object({
    id: key,
    status: key,
    done: z.string().min(1).max(256).nullable(),
    owner: key.nullable(),
    due: key.nullable(),
    place: key.nullable(),
  })
  .strict();
const selection = z
  .array(binding)
  .max(TASK_SOURCE_LIMIT)
  .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length);
const taskSeed = z
  .object({
    revision: key.nullable(),
    day: z.string().refine(validDay).optional(),
    state: z.enum(TASK_STATES).optional(),
  })
  .strict();
export type TaskSeed = z.infer<typeof taskSeed>;
const taskFields = [
  "STATUS",
  "CHECKBOX",
  "SELECT",
  "DATE",
  "PEOPLE",
  "PLACE",
] as const;
const visible = (workspaceId: string) => ({
  workspaceId,
  deletedAt: null,
  isArchived: false,
});
export const TASK_BATCH = 500;

/** Resolve live bindings on every read. A deleted or repurposed property
 * disables that source instead of silently writing into a different column. */
async function catalog(tx: Tx, actor: TaskActor) {
  const { workspaceId, userId } = actor;
  const member = await tx.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: {
      role: true,
      user: { select: { name: true, email: true } },
      taskList: { select: { sources: true, revision: true } },
    },
  });
  if (!member || !["OWNER", "ADMIN", "MEMBER"].includes(member.role))
    return null;
  const pages = await tx.page.findMany({
    where: {
      ...visible(workspaceId),
      type: "DATABASE",
      properties: { some: { type: { in: ["STATUS", "SELECT", "CHECKBOX"] } } },
    },
    select: {
      id: true,
      title: true,
      parentId: true,
      icon: true,
      locked: true,
      permissions: { where: { userId }, select: { level: true }, take: 1 },
      properties: {
        where: { type: { in: [...taskFields] } },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, name: true, type: true, config: true },
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const databases = pages.flatMap(({ properties, permissions, ...page }) => {
    const caps = pageCapabilitiesFromRelation(member.role, permissions);
    if (!caps.read) return [];
    const fields = properties
      .filter((f) => !(f.config as { primary?: boolean } | null)?.primary)
      .map(taskField);
    if (!fields.some(taskStatusField)) return [];
    return [{ ...page, locked: page.locked || !caps.edit, fields }];
  });
  const saved = member.taskList;
  const candidates = saved
    ? (selection.safeParse(saved.sources).data ?? [])
    : suggestedTaskSources(databases);
  const sources = bindTaskSources(databases, candidates);
  const bindings = candidates.filter((b) => sources.some((s) => s.id === b.id));
  return {
    databases,
    bindings,
    sources,
    revision: saved?.revision ?? null,
    unavailable: candidates.length - bindings.length,
    user: member.user,
    role: member.role,
  };
}

export async function taskSnapshot(
  actor: TaskActor,
  after?: { cursor: string; revision: string | null },
): Promise<TaskSnapshot | null> {
  if (
    after &&
    (!key.safeParse(after.cursor).success ||
      !key.nullable().safeParse(after.revision).success)
  )
    return null;
  const data = await catalog(prisma, actor);
  if (!data || (after && after.revision !== data.revision)) return null;
  const { sources, databases, bindings, revision, unavailable, user, role } =
    data;
  const bySource = new Map(sources.map((s) => [s.id, s]));
  const propertyIds = bindings.flatMap((b) =>
    [b.status, b.due, b.owner, b.place].filter((id): id is string => !!id),
  );
  const { workspaceId, userId } = actor;
  const rows = sources.length
    ? await prisma.page.findMany({
        where: {
          ...visible(workspaceId),
          type: "PAGE",
          parentId: { in: [...bySource.keys()] },
          parent: { is: { ...visible(workspaceId), type: "DATABASE" } },
          ...(after ? { id: { gt: after.cursor } } : {}),
        },
        select: {
          id: true,
          title: true,
          icon: true,
          locked: true,
          parentId: true,
          createdAt: true,
          updatedAt: true,
          permissions: { where: { userId }, select: { level: true }, take: 1 },
          propertyValues: {
            where: { propertyId: { in: propertyIds } },
            select: { propertyId: true, value: true },
          },
        },
        orderBy: { id: "asc" },
        take: TASK_BATCH + 1,
      })
    : [];
  const names = ownerAliases(user.name, user.email, userId);
  const entries = rows.slice(0, TASK_BATCH).flatMap((row) => {
    const source = bySource.get(row.parentId ?? "");
    const caps = pageCapabilitiesFromRelation(role, row.permissions);
    if (!source || !caps.read) return [];
    return [
      taskEntry({ ...row, locked: row.locked || !caps.edit }, source, names),
    ];
  });
  return {
    databases,
    bindings,
    revision,
    unavailable,
    entries,
    cursor: rows.length > TASK_BATCH ? rows[TASK_BATCH - 1].id : null,
  };
}

/** Personal selections only. Never mutate the chosen databases here. */
export async function saveTaskBindings(
  actor: TaskActor,
  revision: string | null,
  items: TaskBinding[],
) {
  const parsed = selection.safeParse(items);
  if (!parsed.success || !key.nullable().safeParse(revision).success)
    return false;
  return prisma.$transaction(async (tx) => {
    const current = await catalog(tx, actor);
    if (
      !current ||
      current.revision !== revision ||
      bindTaskSources(current.databases, parsed.data).length !==
        parsed.data.length
    )
      return false;
    const data = { revision: randomUUID(), sources: parsed.data };
    const { workspaceId, userId } = actor;
    const result = revision
      ? await tx.memberTasks.updateMany({
          where: { workspaceId, userId, revision },
          data,
        })
      : await tx.memberTasks.createMany({
          data: [{ workspaceId, userId, ...data }],
          skipDuplicates: true,
        });
    return result.count === 1;
  });
}

/** New tasks use the normal row transaction and UNIQUE_ID allocation.
 * Neither the person nor any raw cell value is accepted from the client. */
export async function initialTaskCells(
  tx: Tx,
  actor: TaskActor,
  databaseId: string,
  seed: TaskSeed,
) {
  const parsed = taskSeed.safeParse(seed);
  if (!parsed.success) return null;
  const data = await catalog(tx, actor);
  if (!data || data.revision !== parsed.data.revision) return null;
  const db = data.databases.find((d) => d.id === databaseId);
  const binding = data.bindings.find((b) => b.id === databaseId);
  const source = db && binding && bindTaskSource(db, binding);
  if (!source || source.locked) return null;
  const { state = "todo", day } = parsed.data;
  if (day && !source.due) return null;
  const option = optionFor(source, state);
  if (!option) return null;
  const initial = new Map<string, Prisma.InputJsonValue | null>();
  const value = optionValue(source, option);
  if (value) initial.set(source.status, value);
  if (source.owner)
    initial.set(source.owner, {
      names: [data.user.name?.trim() || data.user.email],
    });
  if (source.due && day) initial.set(source.due, { start: day, allDay: true });
  return initial;
}
