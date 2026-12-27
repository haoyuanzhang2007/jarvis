"use server";

import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { getWorkspaceAccess } from "@/lib/permissions";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import type { Block } from "@/lib/suggestions";

import { guestReadablePageIds } from "@/lib/guest-access";
import {
  normalizeSuggestionBase, syncReviewSession, validateSync, type ReviewSync,
} from "../review-session";

type Result<T = unknown> = ({ ok: true } & T) | { error: string };

async function authorizePage(
  pageId: string,
  needEdit: boolean,
): Promise<{ user: { id: string }; page: { workspaceId: string } } | { error: string }> {
  const user = await requireUser();
  const page = await prisma.page.findUnique({
    where: { id: pageId },
    select: {
      workspaceId: true,
      locked: true,
      deletedAt: true,
      permissions: {
        where: { userId: user.id },
        select: { level: true },
        take: 1,
      },
    },
  });
  if (!page || page.deletedAt) return { error: "Page not found." } as const;
  const access = await getWorkspaceAccess(user.id, page.workspaceId);
  if (!access) return { error: "Page not found." } as const;
  const capabilities = pageCapabilitiesFromRelation(access.role, page.permissions);
  if (!capabilities.read) return { error: "Page not found." } as const;
  if (access.role === "GUEST" && !(await guestReadablePageIds(user.id, page.workspaceId)).has(pageId))
    return { error: "Page not found." } as const;
  if (needEdit && (!capabilities.edit || page.locked)) return { error: "No permission." } as const;
  return { user, page };
}

/**
 * Load the page's in-progress Suggestions session. The base is the committed
 * block snapshot; the pending list is recomputed by the editor against the
 * current document.
 */
export async function loadSuggestionSessionAction(
  pageId: string,
): Promise<
  Result<{ active: boolean; base: Block[] | null; authorId: string | null; paused?: boolean; revision?: string }>
> {
  const auth = await authorizePage(pageId, false);
  if ("error" in auth) return auth;
  const session = await prisma.pageSuggestionSession.findUnique({
    where: { pageId },
    select: { base: true, tracking: true, updatedAt: true },
  });
  const base = normalizeSuggestionBase(session?.base);
  if (!session || !base) {
    return { ok: true, active: false, base: null, authorId: null };
  }
  return {
    ok: true,
    active: true,
    ...(session.tracking === false ? { paused: true } : {}),
    ...(session.updatedAt ? { revision: session.updatedAt.toISOString() } : {}),
    base,
    authorId: null,
  };
}

/**
 * Persist or clear the page's Suggestions session. `active: false` removes the
 * row (the on-screen edits stay). An active session stores the base snapshot and
 * the last writer as its author.
 */
export async function saveSuggestionSessionAction(
  pageId: string,
  input: { active: boolean; base?: unknown; sync?: ReviewSync },
): Promise<Result<{ changed?: boolean; revision?: string | null; snapshot?: import("../page-discussions").PageDiscussions & { pageId: string } }>> {
  const auth = await authorizePage(pageId, true);
  if ("error" in auth) return auth;

  if (!input || typeof input.active !== "boolean") return { error: "Invalid review." };
  if (input.sync !== undefined) {
    const sync = validateSync(input.sync);
    const base = input.active ? normalizeSuggestionBase(input.base) : null;
    if (!sync || (input.active && !base) || (!input.active && sync.changes.size))
      return { error: "Invalid suggestion snapshot." };
    const result = await prisma.$transaction(tx => syncReviewSession(tx, pageId, auth.user.id, base, sync));
    if ("ok" in result && result.changed) {
      try {
        const { getPageDiscussionsAction } = await import("./pages");
        const snapshot = await getPageDiscussionsAction(pageId);
        if (snapshot) return { ...result, snapshot };
      } catch {
        // The transaction already committed. Let the discussion reader retry
        // the optional snapshot without sending the edit a second time.
      }
    }
    return result;
  }
  if (!input.active) {
    await prisma.pageSuggestionSession.deleteMany({ where: { pageId } });
    return { ok: true };
  }

  const base = normalizeSuggestionBase(input.base);
  if (!base) return { error: "Invalid suggestion snapshot." };

  await prisma.pageSuggestionSession.upsert({
    where: { pageId },
    create: { pageId, base },
    update: { base },
  });
  return { ok: true };
}
