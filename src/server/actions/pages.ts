"use server";

import { reminderChanges } from "@/server/page-reminders";
import { randomUUID } from "node:crypto";
import { makeVisual, VISUAL } from "@/lib/visuals/spec";
import { searchPreviewLines } from "@/lib/search-preview";
import { pageDiscussions,discussionQuery,type PageDiscussions } from "@/server/page-discussions";
import { revalidatePath } from "next/cache";
import { localMode } from "@/lib/local-mode";
import { t } from "@/lib/i18n";
import type { PageTreeNode } from "@/server/queries/workspaces";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { isViewType } from "@/lib/view-config-schema";
import { chartKinds, type ChartKind } from "@/lib/chart-options";
import { isCanvas, type DesktopViewType } from "@/lib/dashboard";
import { databasePreset, type SourcePreset } from "@/lib/database-sources";
import { seedDatabaseStructure } from "@/server/database-structure";
import { primaryColumn } from "@/lib/database-primary";
import { isEmptyPageDocument } from "@/lib/empty-page";
import { logActivity } from "@/lib/activity";
import { canonicalJson, contentHashOf } from "@/lib/page-snapshots";
import { PAGE_SAVE_CONFLICT } from "@/lib/page-save";
import { pageSearchText } from "@/lib/search";
import { requireUser } from "@/lib/auth";
import { dispatchWebhooks } from "@/lib/webhooks";
import { notifyPageUpdated } from "@/server/actions/notifications";
import {
  canEditContent,
  getWorkspaceAccess,
  type WorkspaceAccess,
} from "@/lib/permissions";
import { pageScopeFor } from "@/lib/guest-access";
import {
  pageCapabilitiesFromRelation,
  type PageCapabilities,
} from "@/lib/page-access";
import { parsePageContent } from "@/lib/validation";
import { isPagePlacement, placementPlan, type PagePlacement } from "@/lib/page-placement";
import { assertEditableParent } from "@/lib/page-parent";
import { assertScopedProject } from "@/lib/page-project";
import { canEditSchema, type LockRole } from "@/lib/database-lock";
import { prosemirrorToText } from "@/lib/blocks";
import { fileKeyFromUrl, purgeableError, staleFileUrls, subtreeClosure } from "@/lib/trash";
import { storageDriver } from "@/lib/storage";

type Result<T = unknown> = ({ ok: true } & T) | { error: string };

async function authorizePage(
  pageId: string,
): Promise<
  | { error: string }
  | {
      /** The caller, so a caller-scoped check (the guest page scope) can run. */
      userId: string;
      locale?: string | null;
      page: {
        id: string;
        workspaceId: string;
        parentId: string | null;
        deletedAt: Date | null;
        /** Parent kind, so a database row can be audited as a row edit. */
        parent: { type: string } | null;
      };
      access: NonNullable<WorkspaceAccess>;
      /** Effective page rights after the page-level restriction row. */
      capabilities: PageCapabilities;
    }
> {
  const user = await requireUser();
  const page = await prisma.page.findUnique({
    where: { id: pageId },
    select: {
      id: true,
      workspaceId: true,
      parentId: true,
      deletedAt: true,
      parent: { select: { type: true } },
      permissions: {
        where: { userId: user.id },
        select: { level: true },
        take: 1,
      },
    },
  });
  if (!page) return { error: "Page not found." };
  const access = await getWorkspaceAccess(user.id, page.workspaceId);
  if (!access) return { error: "You do not have access to this page." };
  return {
    userId: user.id,
    locale: user.locale,
    page,
    access,
    capabilities: pageCapabilitiesFromRelation(access.role, page.permissions),
  };
}

function revalidateWorkspace(workspaceId: string): void {
  revalidatePath(`/w`, "layout");
  void workspaceId;
}

/**
 * Reduce workspace access to the lock policy's role shape
 * (`src/lib/database-lock.ts`). Only the owner keeps the locked-page content
 * override so the lock stays releasable; admins and members do not.
 */
function lockRoleFor(role: NonNullable<WorkspaceAccess>["role"]): LockRole {
  return {
    isOwner: role === "OWNER",
    isMember: role === "ADMIN" || role === "MEMBER",
  };
}

// The first Server Action initializes the shared action modules. While the
// desktop is starting, check basic editing readiness without creating an empty
// page or reading a document. The result never authorizes a later mutation.
export async function prepareDesktopEditing(workspaceId: string): Promise<boolean> {
  if (!localMode() || typeof workspaceId !== "string" || !/^[\w-]{1,150}$/.test(workspaceId)) return false;
  const user = await requireUser();
  const access = await getWorkspaceAccess(user.id, workspaceId);
  return !!access && canEditContent(access.role);
}

/** Create a page (or database) and return its id. */
export async function createPageAction(input: {
  workspaceId: string;
  parentId?: string | null;
  type?: "PAGE" | "DATABASE";
  /** The local shell can apply a confirmed document row before navigation. */
  returnTreeEntry?: boolean;
  /** New blank databases keep the schema without example tasks. */
  emptyDatabase?: boolean;
  initialView?: DesktopViewType;
  initialChart?: ChartKind;
  customPage?: boolean;
  sourcePreset?:SourcePreset;
  title?: string;
  projectId?: string | null;
}): Promise<Result<{ id: string; slug: string; entry?: PageTreeNode }>> {
  const user = await requireUser();
  const access = await getWorkspaceAccess(user.id, input.workspaceId);
  if (!access || !canEditContent(access.role)) {
    return { error: "You do not have permission to create pages." };
  }
  const workspace = await prisma.workspace.findUnique({
    where: { id: input.workspaceId },
    select: { slug: true },
  });
  if (!workspace) return { error: "Workspace not found." };

  // The parent must live in the same workspace and be editable by the caller:
  // `Page.parentId` is a plain foreign key, so nothing but this check keeps a
  // page inside its tenant (B08), and a page-level READ/COMMENT row on the
  // parent must not become a writable branch.
  const parent = await assertEditableParent({
    workspaceId: input.workspaceId,
    parentId: input.parentId,
    userId: user.id,
    role: access.role,
  });
  if ("error" in parent) return parent;
  const parentId = parent.parentId;

  // The project must live in the same workspace, for the same reason the
  // parent must: `Page.projectId` is a plain foreign key, so nothing but
  // this check keeps the page inside its tenant. A foreign project is
  // refused before anything is written.
  const project = await assertScopedProject({
    workspaceId: input.workspaceId,
    projectId: input.projectId,
  });
  if ("error" in project) return project;

  // Sibling ordering: place the new page after the current maximum.
  const last = await prisma.page.findFirst({
    where: { workspaceId: input.workspaceId, parentId },
    orderBy: { position: "desc" },
    select: { position: true },
  });

  if (input.customPage !== undefined && (typeof input.customPage !== "boolean" || (input.customPage && input.type === "DATABASE"))) {
    return {error:"Choose a document to create a custom page."};
  }
  if (input.sourcePreset !== undefined && (input.type !== "DATABASE" || !databasePreset(input.sourcePreset))) {
    return { error:"Choose a valid database template." };
  }
  if (input.initialChart !== undefined && (input.initialView !== "CHART" || !chartKinds.includes(input.initialChart))) {
    return { error: "Choose a valid chart type." };
  }
  if (input.initialView !== undefined && (input.type !== "DATABASE" || (!isViewType(input.initialView) && !isCanvas(input.initialView)))) {
    return { error: "Choose a valid database layout." };
  }
  // The title field recognizes its localized placeholder as a blank page
  // and gives it the caret. Use one value for storage, search and navigation.
  const title = input.title ?? t(user.locale, input.type === "DATABASE" ? "newDatabase" : "untitled");
  const data: Prisma.PageUncheckedCreateInput = {
    workspaceId: input.workspaceId,
    parentId,
    ...(project.projectId ? { projectId: project.projectId } : {}),
    type: input.type ?? "PAGE",
    ...(input.customPage ? {
      fullWidth:true,
      content:{type:"doc",content:[{type:VISUAL,attrs:{
        ...makeVisual("html"),id:"blk_"+randomUUID(),surface:"page",
      }}]} as Prisma.InputJsonValue,
    } : {}),
    title,
    createdById: user.id,
    position: (last?.position ?? 0) + 1000,
    searchText: pageSearchText(title, null),
  };
  const create = async (db: Prisma.TransactionClient) => {
    const page = await db.page.create({
      data,
      select: { id: true },
    });

    if ((input.type ?? "PAGE") === "DATABASE") {
      await seedDatabaseStructure(page.id, input.emptyDatabase !== true && !input.initialView, db, input.initialView,
        input.sourcePreset ? {preset:input.sourcePreset,zh:user.locale?.startsWith("zh")??false} : undefined,input.initialChart);
    }

    return page;
  };
  const page = input.initialView || input.sourcePreset ? await prisma.$transaction(create) : await create(prisma);

  await dispatchWebhooks(input.workspaceId, "page.created", {
    pageId: page.id,
    type: input.type ?? "PAGE",
  });

  // Returning the committed row avoids rendering the outgoing document and
  // serializing the entire workspace layout again on the way to a blank page.
  // Keep full revalidation for databases, other clients and shared workspaces.
  if (input.returnTreeEntry === true && localMode() && access.role === "OWNER" &&
      data.type === "PAGE" && !input.customPage && !project.projectId) {
    return {
      ok: true, id: page.id, slug: workspace.slug,
      entry: {
        id: page.id, title, parentId, position: data.position ?? 0,
        teamspaceId: null, type: "PAGE", icon: null, isFavorite: false, views: [], coverUrl: null,
      },
    };
  }
  revalidateWorkspace(input.workspaceId);
  return { ok: true, id: page.id, slug: workspace.slug };
}

/**
 * Keep the current title, cover, parents, links and URL when a user starts
 * a database on a blank page. Never turn children into rows implicitly.
 */
export async function startDatabaseAction(pageId: string, preset?: SourcePreset): Promise<Result> {
  if (preset !== undefined && !databasePreset(preset)) return { error: "Unknown data source." };
  const auth = await authorizePage(pageId);
  if ("error" in auth) return auth;
  if (!auth.capabilities.edit || !canEditContent(auth.access.role)) {
    return { error: "You do not have permission to edit this page." };
  }
  const unchanged = await prisma.page.findFirst({
    where: { id: pageId, workspaceId: auth.page.workspaceId, type: "PAGE", deletedAt: null },
    select: { content: true, updatedAt: true },
  });
  if (!unchanged || !isEmptyPageDocument(unchanged.content)) {
    return { error: "Only an empty page can be turned into a database." };
  }
  const created = await prisma.$transaction(async (tx) => {
    // The conditional write checks for a competing save, a new child, a lock
    // or a second click. Roll back the type change if schema creation fails.
    const changed = await tx.page.updateMany({
      where: {
        id: pageId,
        workspaceId: auth.page.workspaceId,
        updatedAt: unchanged.updatedAt,
        deletedAt: null,
        type: "PAGE",
        locked: false,
        schemaLocked: false,
        isArchived: false,
        parent: { isNot: { type: "DATABASE" } },
        children: { none: {} },
        propertyValues: { none: {} },
        properties: { none: {} },
        views: { none: {} },
      },
      data: { type: "DATABASE" },
    });
    if (changed.count !== 1) return false;
    if (preset) await seedDatabaseStructure(pageId, false, tx, "TABLE", {
      preset, zh: !!auth.locale?.startsWith("zh"),
    });
    else await seedDatabaseStructure(pageId, false, tx);
    return true;
  });
  if (!created) return { error: "This page has changed or is no longer an empty, unlocked page." };
  await dispatchWebhooks(auth.page.workspaceId, "page.updated", { pageId, type: "DATABASE" });
  revalidateWorkspace(auth.page.workspaceId);
  return { ok: true };
}

/** Patch a page's title/icon/cover/content. */
export async function updatePageAction(
  pageId: string,
  patch: {
    title?: string;
    icon?: string | null;
    coverUrl?: string | null;
    fullWidth?: boolean;
    smallText?: boolean;
    font?: string;
    lineSpacing?: string;
    locked?: boolean;
    content?: unknown;
    /** Protect the open editor from a concurrent agent / second window. */
    ifContentMatches?: string;
    ifTitleMatches?: string;
  },
  workspaceId?: string,
): Promise<Result<{ updatedAt?: string }>> {
  const auth = await authorizePage(pageId);
  if ("error" in auth) return auth;
  if (workspaceId !== undefined && (auth.page.workspaceId !== workspaceId || auth.page.deletedAt))
    return { error: "Page not found." };
  if (!auth.capabilities.edit) {
    return { error: "You do not have permission to edit this page." };
  }

  // Snapshot the previous revision for history before overwriting content.
  const contentResult =
    patch.content !== undefined
      ? parsePageContent(patch.content)
      : ({ ok: true, doc: undefined } as const);
  if (!contentResult.ok) return { error: contentResult.error };

  const author = await requireUser();
  const previous = await prisma.page.findUnique({
    where: { id: pageId },
    select: { title: true, content: true, locked: true, updatedAt: true },
  });
  const guarded = patch.ifContentMatches !== undefined || patch.ifTitleMatches !== undefined;
  // safeAction can retry when the reply to an already committed autosave
  // was lost. Only an identical body-only request is an acknowledgement.
  // Never skip a title/metadata write or let stale content replace new edits.
  if (previous && patch.ifContentMatches !== undefined && contentResult.doc !== undefined &&
      Object.keys(patch).every(key => key === "content" || key === "ifContentMatches") &&
      canonicalJson(previous.content) === canonicalJson(contentResult.doc)) {
    return { ok: true };
  }
  if ((patch.ifContentMatches !== undefined && patch.ifContentMatches !== contentHashOf(
    previous?.content ?? { type: "doc", content: [{ type: "paragraph" }] },
  )) || (patch.ifTitleMatches !== undefined && patch.ifTitleMatches !== previous?.title)) {
    return { error: PAGE_SAVE_CONFLICT };
  }
  const contentChanged = contentResult.doc !== undefined;
  // R15 (L4): the render-time `Page.locked` gate must
  // also hold here, or any editor can bypass the lock with a direct action call
  // (D6 in docs/specs/realtime-collab.md). The owner keeps the override so the
  // lock stays releasable; only *content* is frozen - the lock toggle, title,
  // icon and layout stay writable.
  if (
    contentChanged &&
    !canEditSchema({ locked: Boolean(previous?.locked) }, lockRoleFor(auth.access.role))
  ) {
    return { error: "This page is locked. Unlock it to edit its content." };
  }
  const titleChanged =
    patch.title !== undefined && previous !== null && patch.title !== previous.title;
  // A save can carry a content doc identical to what is stored (the client
  // normally suppresses those, but a retry or a re-serialized snapshot can
  // still arrive); only a real text/title change is "material" enough to
  // snapshot history or to notify followers (R82.12).
  const beforeText = previous ? prosemirrorToText(previous.content) : "";
  const afterText = contentChanged ? prosemirrorToText(contentResult.doc) : beforeText;
  const contentTextChanged = contentChanged && afterText !== beforeText;
  const materiallyChanged = previous !== null && (titleChanged || contentTextChanged);
  // A failed conditional update must not leave a phantom history entry.
  const version = previous && (contentChanged || titleChanged)
    ? {
        title: previous.title,
        content: (previous.content ?? undefined) as Prisma.InputJsonValue,
        createdById: author.id,
        summary: titleChanged
          ? contentChanged
            ? `Edited content and renamed to “${patch.title}”`
            : `Renamed to “${patch.title}”`
          : "Edited content",
        charDelta: afterText.length - beforeText.length,
      }
    : null;

  // The title and the database's primary text cell are one value, whether
  // edited from the table, the peek, the sidebar or the full document. Scope
  // the mirror to an editable database and use one atomic Prisma nested write.
  const title = patch.title?.slice(0, 500);
  let primaryId: string | undefined;
  if (title !== undefined && titleChanged && auth.page.parentId && auth.page.parent?.type === "DATABASE") {
    const database = await prisma.page.findUnique({
      where: {
        id: auth.page.parentId, workspaceId: auth.page.workspaceId, type: "DATABASE", deletedAt: null,
      },
      select: {
        locked: true,
        permissions: { where: { userId: auth.userId }, select: { level: true }, take: 1 },
        properties: {
          select: { id: true, type: true, config: true },
          orderBy: { position: "asc" },
        },
      },
    });
    if (database && !database.locked && pageCapabilitiesFromRelation(auth.access.role, database.permissions).edit) {
      const primary = primaryColumn(database.properties);
      if (primary?.type === "TEXT") primaryId = primary.id;
    }
  }

  let saved: { updatedAt: Date };
  try {
    saved = await prisma.page.update({
      select: { updatedAt: true },
      where: {
        id: pageId,
        ...(workspaceId !== undefined ? { workspaceId, deletedAt: null } : {}),
        ...(guarded ? { updatedAt: previous?.updatedAt } : {}),
        ...(primaryId ? { parentId: auth.page.parentId, workspaceId: auth.page.workspaceId } : {}),
      },
      data: {
        ...(version ? { versions: { create: version } } : {}),
        ...(title !== undefined ? { title } : {}),
        ...(primaryId && title !== undefined ? {
          propertyValues: {
            upsert: {
              where: { propertyId_pageId: { propertyId: primaryId, pageId } },
              create: { propertyId: primaryId, value: { text: title } },
              update: { value: { text: title } },
            },
          },
        } : {}),
        ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
        ...(patch.coverUrl !== undefined ? { coverUrl: patch.coverUrl } : {}),
        ...(patch.fullWidth !== undefined ? { fullWidth: patch.fullWidth } : {}),
        ...(patch.smallText !== undefined ? { smallText: patch.smallText } : {}),
        ...(patch.font !== undefined ? { font: patch.font.slice(0, 20) } : {}),
        ...(patch.lineSpacing !== undefined
          ? { lineSpacing: patch.lineSpacing.slice(0, 20) }
          : {}),
        ...(patch.locked !== undefined ? { locked: patch.locked } : {}),
        ...(contentResult.doc !== undefined
          ? { content: contentResult.doc as Prisma.InputJsonValue,
              ...reminderChanges(previous?.content,contentResult.doc,auth.userId) }
          : {}),
        // Keep the search mirror in step with whatever changed.
        ...(contentResult.doc !== undefined || patch.title !== undefined
          ? {
              searchText: pageSearchText(
                title ?? previous?.title ?? "",
                contentResult.doc !== undefined ? contentResult.doc : previous?.content,
              ),
            }
          : {}),
      },
    });
  } catch (error) {
    if (guarded && (error as { code?: string } | null)?.code === "P2025") {
      return { error: PAGE_SAVE_CONFLICT };
    }
    throw error;
  }
  await dispatchWebhooks(auth.page.workspaceId, "page.updated", { pageId });
  // A database row is a Page whose parent is the database. Record real title or
  // body edits here too, not only property-cell writes, so LAST_EDITED_BY names
  // the author of the latest edit wherever it was made.
  if (materiallyChanged && auth.page.parent?.type === "DATABASE") {
    await logActivity({
      workspaceId: auth.page.workspaceId,
      actorId: author.id,
      action: "row.edited",
      targetType: "page",
      targetId: pageId,
    });
  }
  // R82.12 — a material edit reaches the page's followers. `notifyPageUpdated`
  // is best-effort and never throws, so the edit's success is unaffected.
  if (materiallyChanged) {
    await notifyPageUpdated(pageId);
  }
  revalidateWorkspace(auth.page.workspaceId);
  return workspaceId !== undefined ? { ok: true, updatedAt: saved.updatedAt.toISOString() } : { ok: true };
}

/**
 * R89.24 — flip the **database schema lock** (`Page.schemaLocked`) for a
 * DATABASE page. The lock itself is a *structural* capability (R89.23:
 * "schema lock toggle ⇒ editSchema"), so the guard is the engine's canonical
 * `canEditSchema`: a member/admin may lock an unlocked database, while only the
 * owner keeps the locked-schema override — that is exactly what keeps the lock
 * releasable once it is on (mirrors `schemaLockDenied` in `database.ts` and the
 * `lockRoleFor` role shape both actions share).
 *
 * Scope: this only writes the boolean. Every existing structural action already
 * reads `Page.schemaLocked` and refuses while it is set, so flipping the flag is
 * the whole point of the toggle. A non-DATABASE page has no schema to lock and
 * is refused here — regular pages use `Page.locked` via `updatePageAction`.
 */
export async function toggleSchemaLockAction(
  pageId: string,
  locked: boolean,
): Promise<Result<{ schemaLocked: boolean }>> {
  const user = await requireUser();
  const page = await prisma.page.findUnique({
    where: { id: pageId },
    select: {
      id: true,
      workspaceId: true,
      type: true,
      schemaLocked: true,
      permissions: {
        where: { userId: user.id },
        select: { level: true },
        take: 1,
      },
    },
  });
  if (!page || page.type !== "DATABASE") return { error: "Database not found." };

  const access = await getWorkspaceAccess(user.id, page.workspaceId);
  if (!access) {
    return { error: "You do not have permission to change this database's lock." };
  }
  const capabilities = pageCapabilitiesFromRelation(access.role, page.permissions);
  if (!capabilities.edit) {
    return { error: "You do not have permission to change this database's lock." };
  }
  // Evaluate the policy against the *current* lock state, so unlocking a locked
  // database is reserved to the owner (the lock stays releasable) while any
  // editor may apply the lock in the first place.
  if (!canEditSchema({ locked: page.schemaLocked }, lockRoleFor(access.role))) {
    return { error: "This database is locked. Only its owner can change the lock." };
  }

  await prisma.page.update({ where: { id: pageId }, data: { schemaLocked: locked } });
  await dispatchWebhooks(page.workspaceId, "page.updated", { pageId });
  revalidateWorkspace(page.workspaceId);
  return { ok: true, schemaLocked: locked };
}

/** Reparent or place next to a sibling. Resolve the destination and the
 * actual gap within one snapshot so a stale drop cannot silently move to a
 * different branch. Only the server decides a position. */
export async function movePageAction(
  pageId: string,
  parentId: string | null,
  placement?: PagePlacement,
): Promise<Result> {
  const auth = await authorizePage(pageId);
  if ("error" in auth) return auth;
  if (auth.page.deletedAt) return { error: "Page not found." };
  if (!auth.capabilities.edit) {
    return { error: "You do not have permission to move this page." };
  }
  if (parentId === pageId) return { error: "A page cannot be its own parent." };
  const stale = { error: "Page order changed. Refresh and move the page again." };
  if (placement !== undefined && (!isPagePlacement(placement) || placement.targetId === pageId)) return stale;
  const { workspaceId } = auth.page;
  try {
    const result = await prisma.$transaction(async tx => {
      const parent = await assertEditableParent({
        workspaceId, parentId, pageId, userId: auth.userId, role: auth.access.role,
      }, tx);
      if ("error" in parent) return parent;
      const checkedParentId = parent.parentId;
      const ancestors = new Set<string>();
      let cursor = checkedParentId;
      while (cursor) {
        if (ancestors.has(cursor)) return { error: "Invalid parent hierarchy." };
        ancestors.add(cursor);
        if (cursor === pageId) return { error: "Cannot move a page into one of its own children." };
        const next: { parentId: string | null } | null = await tx.page.findFirst({
          where: { id: cursor, workspaceId }, select: { parentId: true },
        });
        cursor = next?.parentId ?? null;
      }

      const where = { workspaceId, parentId: checkedParentId, deletedAt: null, id: { not: pageId } };
      let position: number;
      if (placement) {
        const siblings = await tx.page.findMany({
          where,
          orderBy: [{position:"asc"}, {createdAt:"asc"}, {id:"asc"}],
          select: { id: true, position: true },
        });
        const plan = placementPlan(siblings, placement);
        if (!plan) return stale;
        position = plan.position;
        if (plan.adjustments.length) {
          // Tied legacy positions can require a few more slots. Rebalancing is
          // bookkeeping, so do not bump neighbours in 'Recently edited'.
          const affected = await tx.page.findMany({
            where: { ...where, id: { in: plan.adjustments.map(row => row.id) } },
            select: { id: true, updatedAt: true, permissions: {
              where: { userId: auth.userId }, select: { level: true }, take: 1,
            }},
          });
          if (affected.length !== plan.adjustments.length || affected.some(item =>
            !pageCapabilitiesFromRelation(auth.access.role, item.permissions).edit)) return stale;
          const times = new Map(affected.map(item => [item.id, item.updatedAt]));
          for (const { id, position: rank } of plan.adjustments) {
            await tx.page.update({
              where: { ...where, id },
              data: { position: rank, updatedAt: times.get(id) },
            });
          }
        }
      } else {
        const last = await tx.page.findFirst({
          where, orderBy: { position: "desc" }, select: { position: true },
        });
        position = (last?.position ?? 0) + 1000;
      }
      await tx.page.update({
        where: { id: pageId, workspaceId, parentId: auth.page.parentId, deletedAt: null },
        data: { parentId: checkedParentId, position },
      });
      return { ok: true as const };
    }, { isolationLevel: "Serializable" });
    if ("ok" in result) revalidateWorkspace(workspaceId);
    return result;
  } catch (error) {
    if (["P2034", "P2025"].includes((error as {code?:string})?.code ?? "")) return stale;
    throw error;
  }
}

/**
 * Upload URLs that only the purged pages reference — computed *before* the
 * rows go away (reads only) so storage cleanup happens after a successful
 * delete and never in front of it.
 */
async function collectStaleFileUrls(
  workspaceId: string,
  purgedIds: string[],
): Promise<string[]> {
  try {
    const [purgedPages, purgedValues, keptPages, keptValues, emoji, workspace] = await Promise.all([
      prisma.page.findMany({
        where: { id: { in: purgedIds } },
        select: { content: true, coverUrl: true },
      }),
      prisma.propertyValue.findMany({
        where: { pageId: { in: purgedIds } },
        select: { value: true },
      }),
      prisma.page.findMany({
        where: { workspaceId, id: { notIn: purgedIds } },
        select: { content: true, coverUrl: true, icon: true },
      }),
      prisma.propertyValue.findMany({
        where: { page: { workspaceId }, pageId: { notIn: purgedIds } },
        select: { value: true },
      }),
      prisma.workspaceEmoji.findMany({ where: {workspaceId}, select:{src:true} }),
      prisma.workspace.findUnique({ where: { id: workspaceId }, select: { icon: true } }),
    ]);
    return staleFileUrls(
      [...purgedPages, ...purgedValues],
      [...keptPages, ...keptValues, ...emoji, workspace],
    );
  } catch (error) {
    console.warn("trash purge: could not scan uploads, skipping file cleanup", error);
    return [];
  }
}

/**
 * Best-effort storage cleanup for purged pages: blobs are removed from the
 * driver and their Asset rows deleted, but a storage hiccup never fails the
 * purge itself (a leaked blob beats a failed delete).
 *
 * Only uploads that belong to `workspaceId` are touched: a page can reference
 * an upload of another workspace (a leaked share link), and that blob is not
 * ours to delete (B38) — neither the object nor its Asset row.
 */
async function dropPurgedFiles(urls: string[], workspaceId: string): Promise<void> {
  if (urls.length === 0) return;
  try {
    const ownedUrls: string[] = [];
    const keys: string[] = [];
    for (const url of urls) {
      const key = fileKeyFromUrl(url, workspaceId);
      if (!key) continue;
      ownedUrls.push(url);
      keys.push(key);
    }
    if (!keys.length) return;
    const driver = storageDriver();
    await Promise.all(
      keys.map(async (key) => {
        try {
          await driver.remove(key);
        } catch {
          // Best-effort: a missing blob is already the desired end state.
        }
      }),
    );
    await prisma.asset.deleteMany({ where: { url: { in: ownedUrls } } });
  } catch (error) {
    console.warn("trash purge: upload cleanup failed", error);
  }
}

/** Permanently delete every page in the workspace trash (one transaction). */
export async function emptyTrashAction(workspaceId: string): Promise<Result<{ deleted: number }>> {
  const user = await requireUser();
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access || !canEditContent(access.role)) {
    return { error: "You do not have permission to empty the trash." };
  }
  const trashed = await prisma.page.findMany({
    where: { workspaceId, deletedAt: { not: null } },
    select: { id: true },
  });
  if (trashed.length === 0) return { ok: true, deleted: 0 };

  // Purge the whole subtree of every trashed page, scoped to this workspace:
  // children (and any pre-existing invisible orphan under a trashed parent)
  // go with their parent instead of being silently cascade-deleted by the
  // database with no chance to clean up their uploads.
  const nodes = await prisma.page.findMany({
    where: { workspaceId },
    select: { id: true, parentId: true },
  });
  const ids = subtreeClosure(
    nodes,
    trashed.map((page) => page.id),
  );
  const staleUrls = await collectStaleFileUrls(workspaceId, ids);
  const result = await prisma.page.deleteMany({
    where: { id: { in: ids }, workspaceId },
  });
  await dropPurgedFiles(staleUrls, workspaceId);
  revalidateWorkspace(workspaceId);
  return { ok: true, deleted: result.count };
}

/**
 * Read a document for synced views and in-place page editors. Editing still
 * requires a separate server-side permission check on every save.
 *
 * The page scope applies here too: a `GUEST` may only read the pages shared
 * with them, so a page outside their scope is refused exactly like the
 * single-page read over HTTP (`GET /api/v1/pages/[pageId]` answers 404, never
 * a leak). Membership alone is not enough — a guest is a workspace member.
 */
export async function getPageContentAction(pageId: string, withComments = false, workspaceId?: string) {
  return readPageContent(pageId, withComments, workspaceId);
}

async function readPageContent(
  pageId: string,
  withComments: boolean,
  workspaceId?: string,
): Promise<
  | { id: string; title: string; icon: string | null; content: unknown; editable: boolean;discussions?:PageDiscussions }
  | { error: string }
> {
  const auth = await authorizePage(pageId);
  if ("error" in auth) return auth;
  if (!auth.capabilities.read || (workspaceId !== undefined && auth.page.workspaceId !== workspaceId))
    return { error: "Page not found." };
  // A trashed page is gone: the read API answers 404 for it, so this action
  // must not hand its document out either.
  if (auth.page.deletedAt) return { error: "Page not found." };
  const visiblePageIds = await pageScopeFor(auth.userId, auth.page.workspaceId, auth.access.role);
  if (visiblePageIds && !visiblePageIds.has(auth.page.id)) {
    return { error: "Page not found." };
  }
  const where={id:pageId,workspaceId:auth.page.workspaceId,deletedAt:null};
  const select={id:true,title:true,icon:true,content:true,locked:true} as const;
  const page=withComments===true
    ?await prisma.page.findUnique({where,select:{...select,comments:discussionQuery}})
    :await prisma.page.findUnique({where,select});
  if(!page)return {error:"Page not found."};
  const result={id:page.id,title:page.title,icon:page.icon,content:page.content,
    editable:auth.capabilities.edit&&!page.locked};
  if("comments" in page && Array.isArray(page.comments)){
    return {...result,discussions:{...pageDiscussions({content:page.content,comments:page.comments},auth.userId),
      currentUserId:auth.userId,canComment:auth.capabilities.comment}};
  }
  return result;
}

/** The hover card needs a bounded excerpt. Reuse all membership, trash and
 * guest-scope checks from the editor without returning the document itself. */
export async function getSearchPreviewAction(pageId: string) {
  const page = await getPageContentAction(pageId);
  if ("error" in page) return null;
  return searchPreviewLines(page.content);
}

export async function getPageRowPreviewAction(workspaceId: string, pageId: string) {
  if (![workspaceId, pageId].every(value => typeof value === "string" && /^[\w-]{1,150}$/.test(value)))
    return null;
  const page = await readPageContent(pageId, false, workspaceId);
  if ("error" in page) return null;
  return searchPreviewLines(page.content, "page");
}

/** Resolve local links with the page's own permissions and a short excerpt.
 * No HTML request, third-party metadata service or remote favicon is needed. */
export async function getBookmarkPreviewAction(slug:string,pageId:string){
  if(typeof slug!=="string"||typeof pageId!=="string"||!/^[\w-]{1,128}$/.test(slug)||!/^[\w-]{1,128}$/.test(pageId))return null;
  const page=await getPageContentAction(pageId);
  if("error" in page)return null;
  const inWorkspace=await prisma.page.findFirst({
    where:{id:pageId,deletedAt:null,workspace:{slug}},select:{id:true},
  });
  if(!inWorkspace)return null;
  return {title:page.title,description:prosemirrorToText(page.content).replace(/\s+/g," ").trim().slice(0,240)};
}

export async function getTabPreviewAction(pageId: string) {
  const page = await getPageContentAction(pageId);
  if ("error" in page) return null;
  return prosemirrorToText(page.content).replace(/[ \t]+/g, " ").slice(0, 420);
}

/**
 * The page a follow or a favorite may point at.
 *
 * `PageFollow.pageId` and `Favorite.pageId` are plain foreign keys, so nothing
 * but this check keeps the subscription inside its tenant: a member of
 * workspace A could otherwise follow a page of workspace B and be told about
 * every edit of it — the notice carries the page's title. The page must live
 * in the caller's own workspace, and a guest is held to the pages they may
 * open (the scope the page route applies).
 *
 * The query is tenant-scoped, so a foreign page is never even read and the
 * message never names it.
 */
async function assertSubscribablePage(input: {
  userId: string;
  workspaceId: string;
  role: NonNullable<WorkspaceAccess>["role"];
  pageId: string;
}): Promise<{ error: string } | { ok: true }> {
  const page = await prisma.page.findFirst({
    where: { id: input.pageId, workspaceId: input.workspaceId, deletedAt: null },
    select: { id: true },
  });
  if (!page) return { error: "Page not found." };
  const visiblePageIds = await pageScopeFor(
    input.userId,
    input.workspaceId,
    input.role,
  );
  if (visiblePageIds && !visiblePageIds.has(page.id)) {
    return { error: "Page not found." };
  }
  return { ok: true };
}

export async function toggleFavoriteAction(
  workspaceId: string,
  pageId: string,
): Promise<Result<{ favorite: boolean }>> {
  const user = await requireUser();
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access) return { error: "No access." };
  const target = await assertSubscribablePage({
    userId: user.id,
    workspaceId,
    role: access.role,
    pageId,
  });
  if ("error" in target) return target;
  const existing = await prisma.favorite.findUnique({
    where: { userId_pageId: { userId: user.id, pageId } },
  });
  if (existing) {
    await prisma.favorite.delete({ where: { id: existing.id } });
    revalidateWorkspace(workspaceId);
    return { ok: true, favorite: false };
  }
  await prisma.favorite.create({ data: { userId: user.id, pageId } });
  revalidateWorkspace(workspaceId);
  return { ok: true, favorite: true };
}

export async function toggleFollowAction(
  workspaceId: string,
  pageId: string,
): Promise<Result<{ following: boolean }>> {
  const user = await requireUser();
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access) return { error: "No access." };
  const target = await assertSubscribablePage({
    userId: user.id,
    workspaceId,
    role: access.role,
    pageId,
  });
  if ("error" in target) return target;
  const existing = await prisma.pageFollow.findUnique({
    where: { userId_pageId: { userId: user.id, pageId } },
  });
  if (existing) {
    await prisma.pageFollow.delete({ where: { id: existing.id } });
    revalidateWorkspace(workspaceId);
    return { ok: true, following: false };
  }
  await prisma.pageFollow.create({ data: { userId: user.id, pageId } });
  revalidateWorkspace(workspaceId);
  return { ok: true, following: true };
}

/** Move a page (and its subtree) to another workspace the user can edit. */
export async function transferPageAction(
  pageId: string,
  targetWorkspaceId: string,
): Promise<Result> {
  const auth = await authorizePage(pageId);
  if ("error" in auth) return auth;
  const page = { workspaceId: auth.page.workspaceId };
  if (page.workspaceId === targetWorkspaceId) {
    return { error: "That page is already in this workspace." };
  }

  if (!auth.capabilities.edit) {
    return { error: "You do not have permission to move this page." };
  }
  const targetAccess = await getWorkspaceAccess(auth.userId, targetWorkspaceId);
  if (!targetAccess || !canEditContent(targetAccess.role)) {
    return { error: "You do not have permission in the target workspace." };
  }

  // Collect the page and every descendant.
  const nodes = await prisma.page.findMany({
    where: { workspaceId: page.workspaceId },
    select: { id: true, parentId: true },
  });
  const childrenByParent = new Map<string, string[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const list = childrenByParent.get(node.parentId) ?? [];
    list.push(node.id);
    childrenByParent.set(node.parentId, list);
  }
  const ids: string[] = [];
  const queue = [pageId];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    ids.push(current);
    for (const child of childrenByParent.get(current) ?? []) queue.push(child);
  }

  await prisma.page.updateMany({
    where: { id: { in: ids } },
    data: { workspaceId: targetWorkspaceId },
  });
  // The moved root becomes a top-level page in the target workspace.
  await prisma.page.update({ where: { id: pageId }, data: { parentId: null } });

  revalidatePath("/w", "layout");
  return { ok: true };
}

/** Soft-delete a page (moves it to Trash). */
export async function archivePageAction(pageId: string): Promise<Result> {
  const auth = await authorizePage(pageId);
  if ("error" in auth) return auth;
  if (!auth.capabilities.edit) {
    return { error: "You do not have permission to delete this page." };
  }
  // Trash the whole subtree in one update. A child left live would still be
  // reachable by its direct URL even though its parent is hidden from the tree.
  const nodes = await prisma.page.findMany({
    where: { workspaceId: auth.page.workspaceId },
    select: { id: true, parentId: true },
  });
  const ids = subtreeClosure(nodes, [pageId]);
  await prisma.page.updateMany({
    where: { id: { in: ids }, workspaceId: auth.page.workspaceId, deletedAt: null },
    data: { deletedAt: new Date(), isArchived: true },
  });
  await logActivity({
    workspaceId: auth.page.workspaceId,
    actorId: null,
    action: "page.archived",
    targetType: "page",
    targetId: pageId,
  });
  revalidateWorkspace(auth.page.workspaceId);
  return { ok: true };
}

export async function restorePageAction(pageId: string): Promise<Result> {
  const auth = await authorizePage(pageId);
  if ("error" in auth) return auth;
  if (!auth.capabilities.edit) {
    return { error: "You do not have permission to restore this page." };
  }
  // Only trashed pages restore: a live page (or a double restore) is a no-op
  // that would otherwise log activity and pretend something happened.
  if (!auth.page.deletedAt) {
    return { error: "This page is not in the trash." };
  }
  // A page whose parent is still in the trash would restore into an invisible
  // branch, so re-attach it at the workspace root in that case.
  const parentId = auth.page.parentId;
  const parentTrashed = parentId
    ? await prisma.page.findFirst({
        where: { id: parentId, deletedAt: { not: null } },
        select: { id: true },
      })
    : null;
  const nodes = await prisma.page.findMany({
    where: { workspaceId: auth.page.workspaceId },
    select: { id: true, parentId: true },
  });
  const ids = subtreeClosure(nodes, [pageId]);
  await prisma.page.updateMany({
    where: { id: { in: ids }, workspaceId: auth.page.workspaceId },
    data: { deletedAt: null, isArchived: false },
  });
  if (parentTrashed) {
    await prisma.page.update({ where: { id: pageId }, data: { parentId: null } });
  }
  await logActivity({
    workspaceId: auth.page.workspaceId,
    actorId: null,
    action: "page.restored",
    targetType: "page",
    targetId: pageId,
  });
  revalidateWorkspace(auth.page.workspaceId);
  return { ok: true };
}

/**
 * Permanently delete a trashed page and its subtree.
 *
 * Guards: edit permission, the page must actually be in the trash, and it must
 * belong to `workspaceId` (the trash the caller is acting from) — a purge can
 * never cross workspace boundaries even for a user with access to both.
 */
export async function deletePageAction(pageId: string, workspaceId: string): Promise<Result> {
  const auth = await authorizePage(pageId);
  if ("error" in auth) return auth;
  if (!auth.capabilities.edit) {
    return { error: "You do not have permission to delete this page." };
  }
  const guard = purgeableError(auth.page, workspaceId);
  if (guard) return { error: guard };

  const nodes = await prisma.page.findMany({
    where: { workspaceId: auth.page.workspaceId },
    select: { id: true, parentId: true },
  });
  const ids = subtreeClosure(nodes, [pageId]);
  const staleUrls = await collectStaleFileUrls(auth.page.workspaceId, ids);
  // Children cascade in the database, but the id set is explicit so the purge
  // stays deterministic (and so uploads are cleaned up for every page lost).
  await prisma.page.deleteMany({
    where: { id: { in: ids }, workspaceId: auth.page.workspaceId },
  });
  await dropPurgedFiles(staleUrls, auth.page.workspaceId);
  await logActivity({
    workspaceId: auth.page.workspaceId,
    actorId: null,
    action: "page.deleted",
    targetType: "page",
    targetId: pageId,
  });
  revalidateWorkspace(auth.page.workspaceId);
  return { ok: true };
}

/** A discussion update doesn't need to render the workspace tree, editor
 * and database again. Resolve the caller independently on every refresh. */
export async function getPageDiscussionsAction(pageId:string){
  if(typeof pageId!=="string" || !pageId || pageId.length>128)return null;
  const auth=await authorizePage(pageId);
  if("error" in auth)return null;
  const {capabilities,userId,page,access}=auth;
  if(!capabilities.read||page.deletedAt)return null;
  if(access.role==="GUEST"){
    const {guestReadablePageIds}=await import("@/lib/guest-access");
    if(!(await guestReadablePageIds(userId,page.workspaceId)).has(pageId))return null;
  }
  const data=await prisma.page.findFirst({
    where:{id:pageId,workspaceId:page.workspaceId,deletedAt:null},
    select:{content:true,comments:discussionQuery},
  });
  if(!data)return null;
  return {pageId, ...pageDiscussions(data,userId),currentUserId:userId,canComment:capabilities.comment};
}

/** Load just the discussions attached to a row property. The caller cannot
 * substitute a foreign database/column or open an out-of-scope row. */
export async function getPropertyCommentsAction(pageId:string,propertyId:string){
  if(typeof pageId!=="string"||typeof propertyId!=="string"||pageId.length>128||propertyId.length>128)
    return {error:"Invalid property."} as const;
  if(!propertyId) return {error:"Invalid property."} as const;
  return readRowDiscussions(pageId, {propertyId});
}

export async function getRowCommentsAction(pageId:string,databaseId:string){
  if(typeof pageId!=="string"||typeof databaseId!=="string"||!pageId||!databaseId||pageId.length>128||databaseId.length>128)
    return {error:"Invalid row."} as const;
  return readRowDiscussions(pageId, {databaseId});
}

async function readRowDiscussions(pageId:string, target:{databaseId:string}|{propertyId:string}){
  const auth=await authorizePage(pageId);
  if("error" in auth)return auth;
  const {capabilities,userId,page,access}=auth;
  if(!capabilities.read||page.deletedAt||!page.parentId||page.parent?.type!=="DATABASE"||
    ("databaseId" in target && target.databaseId!==page.parentId))
    return {error:"This row is unavailable."} as const;
  if(access.role==="GUEST"){
    const {guestReadablePageIds}=await import("@/lib/guest-access");
    if(!(await guestReadablePageIds(userId,page.workspaceId)).has(pageId))return {error:"Row not found."} as const;
  }
  const propertyId="propertyId" in target ? target.propertyId : null;
  const column=propertyId?await prisma.property.findFirst({where:{id:propertyId,databasePageId:page.parentId,
    databasePage:{workspaceId:page.workspaceId,deletedAt:null,type:"DATABASE"}},select:{name:true}}):null;
  if(propertyId&&!column)return {error:"This property is no longer available."} as const;
  const result=await prisma.page.findUnique({where:{id:pageId,parentId:page.parentId,workspaceId:page.workspaceId,deletedAt:null,
    parent:{workspaceId:page.workspaceId,deletedAt:null,type:"DATABASE"}},
    select:{title:true,comments:{...discussionQuery,where:{...discussionQuery.where,blockId:null,propertyId}}}});
  if(!result)return {error:"Row not found."} as const;
  const {comments}=pageDiscussions({content:null,comments:result.comments},userId);
  return {comments,title:result.title,name:column?.name??result.title,currentUserId:userId,canComment:capabilities.comment};
}
