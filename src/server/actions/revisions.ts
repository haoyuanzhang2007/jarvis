"use server";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { getWorkspaceAccess } from "@/lib/permissions";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import { pageUpdate, updateWindow, type PageUpdate, type UpdateCursor } from "@/lib/page-updates";
import { normalizeVersionLabel } from "@/lib/version-history";
import {
  revisionPreview,
  type HistoryEntry,
  type HistoryList,
  type HistoryTask,
} from "@/lib/revision-preview";
import { loadVersionAuthors } from "@/server/version-authors";
import { isEffort, codexModelLabel, codexName } from "@/lib/codex-model";
import { agentCreation, agentEditor, isAgentEdit, isBookmark as bookmark } from "@/server/page-attribution";
import type { AgentChange } from "@/lib/agent-changes";

const denied = { error: "Version history requires edit access." } as const;
const stale = {
  error: "The page changed. Refresh version history and review it again.",
} as const;
const limit = 48;
const order = [{ createdAt: "desc" }, { id: "desc" }] as const;
const columns = {
  id: true,
  title: true,
  label: true,
  summary: true,
  origin: true,
  createdAt: true,
  createdById: true,
} as const;
type Meta = Prisma.PageVersionGetPayload<{ select: typeof columns }>;
function obj(v: unknown) {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}
const text = (v: unknown) => (typeof v === "string" ? v : "");

function displayModel(v: unknown, effort: unknown) {
  const id = text(v);
  return id && (isEffort(effort) ? codexModelLabel(id, effort) : codexName(id));
}

async function context(pageId: string) {
  const { id: userId } = await requireUser();
  if (!pageId || typeof pageId !== "string" || pageId.length > 200) return null;
  const page = await prisma.page.findFirst({
    where: { id: pageId, deletedAt: null },
    select: {
      title: true,
      updatedAt: true,
      createdAt: true,
      createdById: true,
      locked: true,
      type: true,
      suggestionSession: { select: { pageId: true } },
      workspaceId: true,
      workspace: { select: { slug: true, ownerId: true } },
      permissions: { where: { userId }, select: { level: true }, take: 1 },
    },
  });
  if (!page) return null;
  const access = await getWorkspaceAccess(userId, page.workspaceId);
  // Guest scope is read-only. A history can contain content deliberately
  // removed from the live document, so read access is insufficient.
  if (
    !access ||
    !pageCapabilitiesFromRelation(access.role, page.permissions).edit
  )
    return null;
  return {
    ...page,
    userId,
    owner: page.workspace.ownerId === userId,
    canEdit: !page.locked && !page.suggestionSession,
  };
}

function event(m: Meta | undefined): HistoryEntry["kind"] {
  if (!m) return "original";
  const kind = obj(m.origin).kind;
  if (kind === "undo" || kind === "restore" || kind === "agent") return kind;
  if (isAgentEdit(m.summary)) return "agent";
  if (
    m.summary?.startsWith("Restored the version from ") ||
    m.summary === "Snapshot before restore"
  )
    return "restore";
  return "person";
}

export async function versionTimelineAction(
  pageId: string,
  cursor?: string,
): Promise<{ history: HistoryList } | { error: string }> {
  const page = await context(pageId);
  if (!page) return denied;
  if (cursor !== undefined && (typeof cursor !== "string" || !cursor))
    return stale;
  // The first item of a subsequent batch was already displayed. Include
  // one older before-image to attribute the last entry of this batch.
  const rows = await prisma.pageVersion.findMany({
    where: { pageId },
    ...(cursor ? { cursor: { id: cursor } } : {}),
    select: columns,
    orderBy: [...order],
    take: limit + (cursor ? 2 : 1),
  });
  if (cursor && rows[0]?.id !== cursor) return stale;
  if (cursor) rows.shift();
  const ids = page.owner
    ? [
        ...new Set(
          rows.map((r) => text(obj(r.origin).messageId)).filter(Boolean),
        ),
      ]
    : [];
  // Before explicit before-undo snapshots, the only durable evidence of
  // a reverted AI edit was the owner's receipt. Keep those dates distinct
  // from the document timestamp and never attach a thread by guessing.
  const legacyRows = rows.filter(
    (r) => !r.origin && isAgentEdit(r.summary),
  );
  const [author, logs, oldUndos, created] = await Promise.all([
    loadVersionAuthors([page.createdById, ...rows.map((r) => r.createdById)]),
    ids.length
      ? prisma.chatMessage.findMany({
          where: {
            id: { in: ids },
            role: "assistant",
            userId: null,
            thread: { createdById: page.userId, workspaceId: page.workspaceId },
          },
          select: { id: true, threadId: true },
        })
      : [],
    page.owner && legacyRows.length
      ? prisma.agentChange.findMany({
          where: {
            pageId,
            undoneAt: { not: null },
            createdAt: { gte: legacyRows.at(-1)!.createdAt },
            tool: {
              in: [
                "edit_page",
                "edit_selection",
                "format_blocks",
                "update_page",
                "format_media",
                "insert_attachment",
              ],
            },
            message: {
              role: "assistant",
              userId: null,
              thread: {
                workspaceId: page.workspaceId,
                createdById: page.userId,
              },
            },
          },
          orderBy: [...order],
          take: limit * 2,
          select: { createdAt: true, undoneAt: true },
        })
      : [],
    page.owner && rows.length <= limit
      ? agentCreation(pageId, page.workspaceId, page.userId)
      : null,
  ]);
  const threads = new Map(logs.map((r) => [r.id, r.threadId]));
  const entries: HistoryEntry[] = [];
  for (let i = cursor ? 0 : -1; i < Math.min(limit, rows.length); i++) {
    const snapshot = rows[i];
    // Each stored snapshot is the document BEFORE the edit. Its origin
    // describes the next newer document, not the snapshot it sits on.
    let k = i + 1;
    while (rows[k] && bookmark(rows[k])) k++;
    const source: Meta | undefined = rows[k];
    const origin = obj(source?.origin);
    const when = snapshot?.createdAt ?? page.updatedAt;
    const oldUndo =
      !!source &&
      !source.origin &&
      event(source) === "agent" &&
      oldUndos.some(
        (c) =>
          c.createdAt >= source.createdAt &&
          c.createdAt < when &&
          c.undoneAt &&
          c.undoneAt <= when,
      );
    const actor = oldUndo
      ? "undo"
      : !source && created
        ? "agent"
        : event(source);
    const threadId = !source
      ? created?.threadId
      : threads.get(text(origin.messageId));
    const legacy =
      !!snapshot &&
      !snapshot.origin &&
      isAgentEdit(snapshot.summary) &&
      (snapshot.label === "Jarvis" || snapshot.label === "Latent AI");
    const name = author(source ? source.createdById : page.createdById)?.name;
    entries.push({
      id: snapshot?.id ?? null,
      title: snapshot?.title ?? page.title,
      createdAt: (snapshot?.createdAt ?? page.updatedAt).toISOString(),
      kind: actor,
      author:
        actor === "agent" ? agentEditor(source) ?? created?.name ?? "Jarvis" : (name ?? null),
      label: legacy ? null : snapshot?.label?.trim() || null,
      summary: source?.summary === "Before Latent AI edit" ? "Before Jarvis edit"
        : source?.summary === "Undid Latent AI edit" ? "Undid Jarvis edit" : source?.summary ?? null,
      previousId: source?.id ?? null,
      ...(typeof origin.model === "string"
        ? { model: displayModel(origin.model, origin.effort) }
        : {}),
      ...(threadId ? { threadId } : {}),
    });
  }
  return {
    history: {
      entries,
      next: rows.length > limit ? rows[limit - 1].id : null,
      workspaceId: page.workspaceId,
      slug: page.workspace.slug,
      currentStamp: page.updatedAt.toISOString(),
      canEdit: page.canEdit,
      hasAgentLog: page.owner,
    },
  };
}

/** The updates sidebar and version history use the same edit permissions,
 * authorship rules and before-images. Resolve the recent bodies in one batch. */
export async function pageUpdatesAction(
  pageId: string,
  cursor?: UpdateCursor,
): Promise<{ updates: PageUpdate[] } | { error: string }> {
  const result = await versionTimelineAction(pageId);
  if ("error" in result) return result;
  const { entries, currentStamp } = result.history;
  const selection = updateWindow(entries, cursor);
  if (!selection) return stale;
  const { entries: recent, offset } = selection;
  const needsCurrent = recent.some((entry) => entry.id === null);
  const ids = new Set(
    recent
      .flatMap((entry) => [entry.id, entry.previousId])
      .filter((id): id is string => !!id),
  );
  const [page, versions] = await Promise.all([
    needsCurrent ? prisma.page.findFirst({
      where: { id: pageId, deletedAt: null, updatedAt: new Date(currentStamp) },
      select: { title: true, content: true },
    }) : null,
    prisma.pageVersion.findMany({
      where: { pageId, id: { in: [...ids] } },
      select: { id: true, title: true, content: true },
    }),
  ]);
  if (needsCurrent && !page) return stale;
  const byId = new Map(versions.map((row) => [row.id, row]));
  const updates: PageUpdate[] = [];
  for (const entry of recent) {
    const after = entry.id ? byId.get(entry.id) : page;
    const before = entry.previousId ? byId.get(entry.previousId) : null;
    if (!after || before === undefined) return stale;
    // The version viewer shows the original document without markup. In the
    // updates feed its title and initial body are the first additions.
    const baseline = before ?? { title: "", content: { type: "doc", content: [] } };
    updates.push(pageUpdate(entry, baseline, after, offset));
  }
  return { updates };
}

export async function previewRevisionAction(
  pageId: string,
  stamp: string,
  id: string | null,
  base: string | null | "current",
) {
  const page = await context(pageId);
  if (!page) return denied;
  if (page.updatedAt.toISOString() !== stamp) return stale;
  const ref = (key: string | null) => {
    const select = { title: true, content: true };
    if (key === null || key === "current")
      return prisma.page.findFirst({
        where: { id: pageId, updatedAt: page.updatedAt, deletedAt: null },
        select,
      });
    if (typeof key !== "string" || !key) return null;
    return prisma.pageVersion.findFirst({ where: { id: key, pageId }, select });
  };
  const [selected, previous] = await Promise.all([
    ref(id),
    base === null ? null : ref(base),
  ]);
  if (!selected || (base !== null && !previous)) return stale;
  return { preview: revisionPreview(previous, selected) };
}

export async function bookmarkRevisionAction(
  pageId: string,
  stamp: string,
  id: string | null,
  value: string | null,
): Promise<{ id: string } | { error: string }> {
  const page = await context(pageId);
  if (!page || !page.canEdit) return denied;
  if (page.updatedAt.toISOString() !== stamp) return stale;
  if (value !== null && typeof value !== "string")
    return { error: "Invalid bookmark." };
  let label;
  try {
    label = normalizeVersionLabel(value);
  } catch {
    return { error: "Choose a name of up to 100 characters." };
  }
  if (id !== null) {
    if (typeof id !== "string" || !id) return stale;
    const saved = await prisma.pageVersion.updateMany({
      where: {
        id,
        pageId,
        page: { updatedAt: page.updatedAt, deletedAt: null, locked: false },
      },
      data: { label },
    });
    return saved.count ? { id } : stale;
  }
  if (!label) return { error: "Enter a bookmark name." };
  // Preserve the exact document the user saw, even if another window
  // edits the live page during the request.
  const live = await prisma.page.findFirst({
    where: {
      id: pageId,
      deletedAt: null,
      updatedAt: page.updatedAt,
      locked: false,
    },
    select: { title: true, content: true },
  });
  if (!live) return stale;
  return prisma.pageVersion.create({
    data: {
      pageId,
      title: live.title,
      content: live.content === null ? Prisma.DbNull : live.content,
      createdById: page.userId,
      label,
      summary: "Bookmarked version",
      origin: { kind: "bookmark" },
    },
    select: { id: true },
  });
}

export async function pageAgentLogAction(
  pageId: string,
  cursor?: string,
): Promise<{ tasks: HistoryTask[]; next: string | null } | { error: string }> {
  const page = await context(pageId);
  if (!page?.owner) return denied;
  if (cursor !== undefined && (typeof cursor !== "string" || !cursor))
    return stale;
  const rows =
    page.type === "DATABASE"
      ? await prisma.page.findMany({
          where: {
            parentId: pageId,
            workspaceId: page.workspaceId,
            deletedAt: null,
          },
          select: { id: true },
        })
      : [];
  // Expose only already rendered receipts, not the private undo journal.
  const changes = await prisma.agentChange.findMany({
    where: {
      pageId: rows.length ? { in: [pageId, ...rows.map((r) => r.id)] } : pageId,
      message: {
        role: "assistant",
        userId: null,
        thread: { workspaceId: page.workspaceId, createdById: page.userId },
      },
    },
    select: {
      id: true,
      pageId: true,
      tool: true,
      label: true,
      undoneAt: true,
      createdAt: true,
      messageId: true,
      message: { select: { threadId: true, meta: true } },
    },
    ...(cursor ? { cursor: { id: cursor } } : {}),
    orderBy: [...order],
    take: limit + (cursor ? 2 : 1),
  });
  if (cursor && changes[0]?.id !== cursor) return stale;
  if (cursor) changes.shift();
  const tasks = changes.slice(0, limit).map((c) => {
    const meta = obj(c.message.meta);
    const shown = Array.isArray(meta.changes)
      ? (meta.changes.find((i) => obj(i).id === c.id) as
          | AgentChange
          | undefined)
      : undefined;
    const change: AgentChange = {
      id: c.id,
      tool: c.tool,
      pageId: c.pageId ?? undefined,
      label: c.label,
      undone: !!c.undoneAt,
      ...(shown?.preview &&
      typeof shown.preview.before === "string" &&
      typeof shown.preview.after === "string"
        ? { preview: shown.preview }
        : {}),
      ...(shown?.verb ? { verb: shown.verb } : {}),
    };
    return {
      change,
      messageId: c.messageId,
      threadId: c.message.threadId,
      createdAt: c.createdAt.toISOString(),
      model: displayModel(meta.model, obj(meta.decision).effort),
    };
  });
  return { tasks, next: changes.length > limit ? changes[limit - 1].id : null };
}
