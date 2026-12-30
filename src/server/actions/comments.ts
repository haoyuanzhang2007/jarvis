"use server";

import { reasonId } from "@/lib/shelf";
import { mirrorReason } from "../shelf/reason";
import { revalidatePath } from "next/cache";
import type { SharePermission, WorkspaceRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { getWorkspaceAccess } from "@/lib/permissions";
import { guestReadablePageIds } from "@/lib/guest-access";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import { commentSchema } from "@/lib/validation";
import { readAnswer, readAssignment, type Assignment } from "@/lib/discussion-agent";
import { discussionIndex, resolveSpans, type DiscussionSpan } from "@/lib/discussion-spans";
import { recordLocalEvent } from "../agent/trigger-events";
import { dispatchWebhooks } from "@/lib/webhooks";
import { logActivity } from "@/lib/activity";
import { splitCommentFiles } from "@/lib/comment-files";
import { extractMentions, mentionMatches } from "@/lib/comments";
import { commentMentionedUserIds } from "@/lib/comment-body";
import {
  anchorPreview,
  blockTextById,
  validateCommentAnchor,
  type CommentAnchorRange,
} from "@/lib/comment-anchors";
import {
  validateThreadDepth,
  type Comment as ThreadComment,
  type DepthIssueReason,
} from "@/lib/comment-threads";

type Snapshot = import("../page-discussions").PageDiscussions & {pageId:string};
type Result<T = unknown> = ({ ok: true; snapshot?: Snapshot } & T) | { error: string };

/** A committed comment must never be resubmitted because the optional
 * read-back failed. Other surfaces continue to receive the full refresh. */
async function refreshComments(pageId:string, inline?:boolean):Promise<{snapshot?:Snapshot}> {
  if(inline===true){
    try {
      const { getPageDiscussionsAction }=await import("./pages");
      const snapshot=await getPageDiscussionsAction(pageId);
      if(snapshot)return {snapshot};
    } catch {
      // Fall back to the same authenticated route as the legacy panel.
    }
  }
  revalidatePath("/w","layout");
  return {};
}

/**
 * The page-level comment gate shared by every comment action.
 *
 * Workspace membership is not enough: a page `READ` row (or a guest outside
 * the guest read scope) must not be able to add, edit, resolve or delete
 * comments. `COMMENT` and above may comment; editing stays separate.
 */
async function commentPermissionError(input: {
  userId: string;
  pageId: string;
  workspaceId: string;
  role: WorkspaceRole;
  permissions: readonly { level: SharePermission }[] | null | undefined;
}): Promise<string | null> {
  if (!pageCapabilitiesFromRelation(input.role, input.permissions).comment) {
    return "You do not have permission to comment.";
  }
  if (input.role === "GUEST") {
    const readable = await guestReadablePageIds(input.userId, input.workspaceId);
    if (!readable.has(input.pageId)) return "Page not found.";
  }
  return null;
}

/**
 * Distinct copy per `validateThreadDepth` issue so a rejected reply tells the
 * author why (R79.1). `cross-thread-parent`/`cycle` are defensive: the chain we
 * feed the validator is linear, so they should not fire on live data.
 */
const REPLY_DEPTH_ERRORS: Record<DepthIssueReason, string> = {
  "missing-parent": "The comment you are replying to no longer exists.",
  "cross-thread-parent": "That comment belongs to a different thread.",
  "max-depth-exceeded": "Replies can only be one level deep.",
  cycle: "That comment's thread is malformed.",
};

export async function addCommentAction(input: {
  reactionOnly?: boolean;
  inlineRefresh?: boolean;
  pageId: string;
  body: string;
  parentId?: string | null;
  blockId?: string;
  quote?: string;
  /** Exact selection start inside `blockId`'s plain text (root comments). */
  anchorFrom?: number;
  /** Exact selection end inside `blockId`'s plain text (root comments). */
  anchorTo?: number;
  spans?: DiscussionSpan[];
  propertyId?: string;
  askAgent?: boolean;
  /** The explicit “Note only” choice also suppresses saved comment triggers. */
  noteOnly?: boolean;
  agentMentionKey?: string;
  /** Aliases matching the editor/event vocabulary. */
  from?: number;
  to?: number;
}): Promise<Result<{ id: string; assignment?: Assignment }>> {
  const user = await requireUser();
  const anchorFrom = input.anchorFrom ?? input.from;
  const anchorTo = input.anchorTo ?? input.to;
  const parsed = commentSchema.safeParse({
    pageId: input.pageId,
    body: input.body,
    parentId: input.parentId ?? null,
    blockId: input.blockId,
    quote: input.quote,
    anchorFrom,
    anchorTo,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid comment." };
  }

  const page = await prisma.page.findUnique({
    where: { id: parsed.data.pageId },
    select: {
      workspaceId: true,
      permissions: {
        where: { userId: user.id },
        select: { level: true },
        take: 1,
      },
    },
  });
  if (!page) return { error: "Page not found." };
  const access = await getWorkspaceAccess(user.id, page.workspaceId);
  if (!access) return { error: "You do not have permission to comment." };
  const denied = await commentPermissionError({
    userId: user.id,
    pageId: parsed.data.pageId,
    workspaceId: page.workspaceId,
    role: access.role,
    permissions: page.permissions,
  });
  if (denied) return { error: denied };

  /**
   * Exact-range anchors are root-only and validated against the page's current
   * stored content before any row is written. The client sends offsets inside
   * one block's plain text; a stale quote, an out-of-bounds range, a missing
   * block or an id belonging to another page fails closed. Legacy callers that
   * send only `blockId`/`quote` keep the block-level anchor they had.
   */
  let spans: DiscussionSpan[] | null = null;
  let anchor: CommentAnchorRange | null = null;
  if (
    !parsed.data.parentId &&
    (parsed.data.anchorFrom !== undefined || parsed.data.anchorTo !== undefined)
  ) {
    const content = await prisma.page.findUnique({
      where: { id: parsed.data.pageId },
      select: { content: true },
    });
    const validation = validateCommentAnchor({
      blockId: parsed.data.blockId,
      blockText: content
        ? blockTextById(content.content, parsed.data.blockId ?? "")
        : null,
      from: parsed.data.anchorFrom,
      to: parsed.data.anchorTo,
      quote: parsed.data.quote,
    });
    if (!validation.ok) return { error: validation.error };
    anchor = validation.anchor;
    if (input.spans !== undefined) {
      spans = resolveSpans(discussionIndex(content?.content),input.spans);
      if (!spans || spans[0].blockId !== parsed.data.blockId || spans[0].from !== anchor?.from ||
          anchorPreview(spans[0].quote) !== anchor.quote)
        return {error:"The selected text changed. Select it again."};
    }
  }
  // Only the server can create a blank discussion root. A reaction belongs
  // to a validated text range and is never an agent request or notification.
  if (input.reactionOnly === true) {
    if (!anchor || !spans?.length || input.askAgent || input.propertyId !== undefined ||
        !validReaction(parsed.data.body)) return { error: "Select text and choose one emoji." };
    const row = await prisma.comment.create({
      data: {
        pageId: parsed.data.pageId, authorId: user.id, body: "",
        blockId: spans[0].blockId, anchorRanges: spans,
        quote: anchor.quote, anchorFrom: anchor.from, anchorTo: anchor.to,
        reactions: { create: { userId: user.id, emoji: parsed.data.body } },
      },
      select: { id: true },
    });
    return { ok: true, id: row.id, ...await refreshComments(parsed.data.pageId, input.inlineRefresh) };
  }
  if(input.propertyId!==undefined) {
    if(parsed.data.parentId||parsed.data.blockId||typeof input.propertyId!=="string"||input.propertyId.length>128)
      return {error:"Choose a database property."};
    const property=await prisma.property.findFirst({where:{
      id:input.propertyId,databasePage:{workspaceId:page.workspaceId,type:"DATABASE",deletedAt:null,
        children:{some:{id:parsed.data.pageId,deletedAt:null}}}
    },select:{id:true}});
    if(!property)return {error:"This property is no longer available."};
  }

  // Thread depth is enforced before the write (R79.1): a reply may only target
  // a thread root, so a reply-to-a-reply creates no row. We walk the prospective
  // parent's ancestor chain, add the pending reply, and let the pure thread model
  // (`validateThreadDepth`, maxDepth 1) flag it. Done before `create` so a bad
  // target never reaches the database.
  //
  // The notification deep-link target: the block anchor belongs to the thread
  // root, so a reply reuses the parent's anchor instead of the reply's own
  // (null) one.
  let threadBlockId: string | undefined = parsed.data.blockId;
  // The exact range belongs to the thread root too. A reply reuses it for its
  // deep-link payload; the reply row itself stores no second anchor.
  let threadAnchor: CommentAnchorRange | null = anchor;

  if (parsed.data.parentId) {
    const parentId = parsed.data.parentId;
    const ancestors: ThreadComment[] = [];
    const seenIds = new Set<string>();
    let parentPageId: string | undefined;
    let cursor: string | null = parentId;
    while (cursor !== null && !seenIds.has(cursor)) {
      seenIds.add(cursor);
      const row: {
        id: string;
        parentId: string | null;
        pageId: string;
        authorId: string;
        body: string;
        createdAt: Date;
      } | null = await prisma.comment.findUnique({
        where: { id: cursor },
        select: {
          id: true,
          parentId: true,
          pageId: true,
          authorId: true,
          body: true,
          createdAt: true,
        },
      });
      if (!row) break;
      if (ancestors.length === 0) parentPageId = row.pageId;
      ancestors.push({
        id: row.id,
        threadId: row.parentId ?? row.id,
        parentId: row.parentId ?? undefined,
        authorId: row.authorId,
        body: row.body,
        createdAt: row.createdAt.toISOString(),
      });
      cursor = row.parentId;
    }

    if (parentPageId !== undefined && parentPageId !== parsed.data.pageId) {
      return { error: "That comment belongs to a different page." };
    }

    const threadId = ancestors[ancestors.length - 1]?.id ?? parentId;
    const pending: ThreadComment = {
      id: "__pending_reply__",
      threadId,
      parentId,
      authorId: user.id,
      body: parsed.data.body,
      createdAt: new Date().toISOString(),
    };
    const issue = validateThreadDepth([...ancestors, pending], { maxDepth: 1 }).find(
      (candidate) => candidate.commentId === pending.id,
    );
    if (issue) return { error: REPLY_DEPTH_ERRORS[issue.reason] };
  }

  let assignment:Assignment|undefined;
  if(input.askAgent===true && input.noteOnly!==true) {
    const {assignDiscussion}=await import("../discussions/assign");
    const result=await assignDiscussion({userId:user.id,workspaceId:page.workspaceId},input.pageId,parsed.data.body,parsed.data.parentId??null);
    if("error" in result)return result;
    assignment=result.assignment;
    // A local jump target only. Never use the supplied key to retrieve a
    // discussion, choose an agent, claim a job or grant access.
    if (parsed.data.blockId && !parsed.data.parentId &&
        typeof input.agentMentionKey === "string" &&
        /^[A-Za-z0-9_-]{8,96}$/.test(input.agentMentionKey)) {
      assignment.mentionKey = input.agentMentionKey;
    }
  }
  const comment = await prisma.comment.create({
    data: {
      ...(assignment?{agent:assignment}:{}),
      ...(spans?{anchorRanges:spans}:{}),
      ...(input.propertyId?{propertyId:input.propertyId}:{}),
      pageId: parsed.data.pageId,
      parentId: parsed.data.parentId ?? null,
      // Anchors belong to the thread root: a reply is rendered inside its
      // parent's thread, so storing a second anchor would only create a jump
      // target that the thread UI never shows.
      blockId: parsed.data.parentId ? undefined : parsed.data.blockId,
      quote: parsed.data.parentId
        ? null
        : (anchor?.quote ?? parsed.data.quote?.trim()) || null,
      // A reply inherits the root's anchor through `parent`; it never stores a
      // second range that the thread UI would not render.
      anchorFrom: parsed.data.parentId ? undefined : (anchor?.from ?? null),
      anchorTo: parsed.data.parentId ? undefined : (anchor?.to ?? null),
      authorId: user.id,
      body: parsed.data.body,
    },
    select: { id: true },
  });

  if (parsed.data.parentId) {
    const parent = await prisma.comment.findUnique({
      where: { id: parsed.data.parentId },
      select: {
        authorId: true,
        blockId: true,
        anchorFrom: true,
        anchorTo: true,
        quote: true,
      },
    });
    threadBlockId = parent?.blockId ?? undefined;
    threadAnchor =
      parent &&
      typeof parent.anchorFrom === "number" &&
      typeof parent.anchorTo === "number" &&
      parent.quote !== null
        ? {
            from: parent.anchorFrom,
            to: parent.anchorTo,
            quote: parent.quote,
          }
        : null;
    if (parent && parent.authorId !== user.id) {
      // The reply reaches the author of the parent comment only while they
      // still are a member of the workspace — the mention path below resolves
      // the same set before it writes a row. A member who was removed must not
      // be told that somebody answered their comment.
      const parentAccess = await getWorkspaceAccess(parent.authorId, page.workspaceId);
      if (parentAccess) {
        await prisma.notification.create({
          data: {
            userId: parent.authorId,
            type: "comment.reply",
            // B136: the payload names the workspace, like the other two
            // notification types do — without it the row cannot be attributed
            // to a workspace at all.
            payload: {
              workspaceId: page.workspaceId,
              pageId: parsed.data.pageId,
              commentId: comment.id,
              ...(threadBlockId ? { blockId: threadBlockId } : {}),
              ...(threadBlockId && threadAnchor
                ? {
                    anchorFrom: threadAnchor.from,
                    anchorTo: threadAnchor.to,
                  }
                : {}),
            },
          },
        });
      }
    }
  }

  // Mentions: `@Ada` or `@ada@example.com` notifies workspace members whose name
  // (or email address) matches. Typed mention tokens from the composer
  // (`@[Ada](user:<id>)`) carry the user id directly and must notify too; page,
  // project and milestone tokens are navigable references, not user mentions.
  // The author is never notified of themselves.
  const commentText = splitCommentFiles(parsed.data.body).text;
  const mentions = extractMentions(commentText);
  const mentionedUserIds = new Set(commentMentionedUserIds(commentText));
  if (mentions.length > 0 || mentionedUserIds.size > 0) {
    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId: page.workspaceId },
      select: {
        userId: true,
        role: true,
        user: { select: { name: true, email: true } },
      },
    });
    const targets = members.filter(
      (member) =>
        member.userId !== user.id &&
        (mentionedUserIds.has(member.userId) ||
          mentions.some((mention) => mentionMatches(mention, member.user))),
    );
    // A guest only reaches the pages in their read scope. A mention is a
    // notification carrying the page id, so a guest outside that scope must
    // not receive it (and must not learn that the page exists) even though
    // they are a workspace member. Members and admins reach the whole
    // workspace, and an explicit page READ row still lets them open the page.
    const deliverable: typeof targets = [];
    for (const target of targets) {
      if (target.role !== "GUEST") {
        deliverable.push(target);
        continue;
      }
      const readable = await guestReadablePageIds(
        target.userId,
        page.workspaceId,
      );
      if (readable.has(parsed.data.pageId)) deliverable.push(target);
    }
    if (deliverable.length > 0) {
      await prisma.notification.createMany({
        data: deliverable.map((target) => ({
          userId: target.userId,
          type: "page.mention",
          // B136: the payload names the workspace, like the other two
          // notification types do — without it the row cannot be attributed
          // to a workspace at all.
          payload: {
            workspaceId: page.workspaceId,
            pageId: parsed.data.pageId,
            commentId: comment.id,
            ...(threadBlockId ? { blockId: threadBlockId } : {}),
            ...(threadBlockId && threadAnchor
              ? {
                  anchorFrom: threadAnchor.from,
                  anchorTo: threadAnchor.to,
                }
              : {}),
          },
        })),
      });
    }
  }

  await logActivity({
    workspaceId: page.workspaceId,
    actorId: user.id,
    action: "comment.created",
    targetType: "comment",
    targetId: comment.id,
    meta: { pageId: parsed.data.pageId },
  });

  await dispatchWebhooks(page.workspaceId, "comment.created", {
    pageId: parsed.data.pageId,
    commentId: comment.id,
  });
  if(!assignment && input.noteOnly!==true)await recordLocalEvent({workspaceId:page.workspaceId,userId:user.id},
    {kind:"comment",pageId:parsed.data.pageId,commentId:comment.id});
  const refresh=await refreshComments(parsed.data.pageId,input.inlineRefresh);
  return { ok: true, id: comment.id, ...(assignment?{assignment}:{}), ...refresh };
}

function validReaction(value: string) {
  if (!value || value.length > 48 || !/(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3)/u.test(value)) return false;
  return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value)].length === 1;
}

/** Add or remove your emoji reaction on a comment. */
export async function toggleCommentReactionAction(
  commentId: string,
  emoji: string,
  inlineRefresh?: boolean,
): Promise<Result<{ reacted: boolean }>> {
  const user = await requireUser();
  // Slicing at eight UTF-16 units breaks families, flags and skin tones.
  const clean = typeof emoji === "string" ? emoji.trim() : "";
  if (!validReaction(clean)) return { error: "Pick an emoji." };
  const comment = await prisma.comment.findUnique({
    where: { id: commentId },
    select: {
      id: true,
      body: true,
      blockId: true,
      pageId: true,
      page: {
        select: {
          workspaceId: true,
          permissions: {
            where: { userId: user.id },
            select: { level: true },
            take: 1,
          },
        },
      },
    },
  });
  if (!comment) return { error: "Comment not found." };
  const access = await getWorkspaceAccess(user.id, comment.page.workspaceId);
  if (!access) return { error: "You do not have permission to react." };
  const denied = await commentPermissionError({
    userId: user.id,
    pageId: comment.pageId,
    workspaceId: comment.page.workspaceId,
    role: access.role,
    permissions: comment.page.permissions,
  });
  if (denied) return { error: denied };

  const existing = await prisma.commentReaction.findUnique({
    where: { commentId_userId_emoji: { commentId, userId: user.id, emoji: clean } },
    select: { id: true },
  });
  if (existing) {
    const remove = prisma.commentReaction.delete({ where: { id: existing.id } });
    if (comment.body === "" && comment.blockId) {
      await prisma.$transaction([
        remove,
        prisma.comment.deleteMany({ where: {
          id: commentId, body: "", parentId: null, blockId: comment.blockId,
          replies: { none: {} }, reactions: { none: {} },
        } }),
      ]);
    } else {
      await remove;
    }
    return { ok: true, reacted: false, ...await refreshComments(comment.pageId,inlineRefresh) };
  }
  await prisma.commentReaction.create({
    data: { commentId, userId: user.id, emoji: clean },
  });
  return { ok: true, reacted: true, ...await refreshComments(comment.pageId,inlineRefresh) };
}

/** Edit a comment you wrote (admins can fix anyone's). */
export async function editCommentAction(
  commentId: string,
  body: string,
  inlineRefresh?: boolean,
): Promise<Result<{ edited: boolean }>> {
  const user = await requireUser();
  const text = (body ?? "").trim();
  if (!text) return { error: "A comment cannot be empty." };
  if (text.length > 4000) return { error: "That comment is too long." };

  const comment = await prisma.comment.findUnique({
    where: { id: commentId },
    select: {
      id: true,
      pageId: true,
      suggestion: true,
      authorId: true,
      agent: true,
      page: {
        select: {
          workspaceId: true,
          permissions: {
            where: { userId: user.id },
            select: { level: true },
            take: 1,
          },
        },
      },
    },
  });
  if (!comment) return { error: "Comment not found." };
  if (comment.suggestion) return { error: "Use the suggestion review controls." };
  const access = await getWorkspaceAccess(user.id, comment.page.workspaceId);
  if (!access) return { error: "No permission." };
  const denied = await commentPermissionError({
    userId: user.id,
    pageId: comment.pageId,
    workspaceId: comment.page.workspaceId,
    role: access.role,
    permissions: comment.page.permissions,
  });
  if (denied) return { error: denied };
  const isAdmin = access.role === "OWNER" || access.role === "ADMIN";
  if (comment.authorId !== user.id && !isAdmin) {
    return { error: "You can only edit your own comments." };
  }

  if (readAnswer(comment.agent))return {error:"Agent replies belong to the work log."};
  if (readAssignment(comment.agent))return {error:"Post a follow-up to change an agent request."};
  if (commentId === reasonId(comment.pageId)) {
    await prisma.$transaction(async tx => {
      await tx.comment.update({ where: { id: commentId }, data: { body: text } });
      await mirrorReason(tx, comment.pageId, text);
    });
  } else {
    await prisma.comment.update({ where: { id: commentId }, data: { body: text } });
  }
  await logActivity({
    workspaceId: comment.page.workspaceId,
    actorId: user.id,
    action: "comment.edited",
    targetType: "comment",
    targetId: commentId,
    meta: { pageId: comment.pageId },
  });
  return { ok: true, edited: true, ...await refreshComments(comment.pageId,inlineRefresh) };
}

export async function resolveCommentAction(
  commentId: string,
  resolved: boolean,
  inlineRefresh?: boolean,
): Promise<Result> {
  const user = await requireUser();
  const comment = await prisma.comment.findUnique({
    where: { id: commentId },
    select: {
      id: true,
      pageId: true,
      suggestion: true,
      page: {
        select: {
          workspaceId: true,
          permissions: {
            where: { userId: user.id },
            select: { level: true },
            take: 1,
          },
        },
      },
    },
  });
  if (!comment) return { error: "Comment not found." };
  if (comment.suggestion) return { error: "Use the suggestion review controls." };
  const access = await getWorkspaceAccess(user.id, comment.page.workspaceId);
  if (!access) return { error: "No permission." };
  const denied = await commentPermissionError({
    userId: user.id,
    pageId: comment.pageId,
    workspaceId: comment.page.workspaceId,
    role: access.role,
    permissions: comment.page.permissions,
  });
  if (denied) return { error: denied };
  await prisma.comment.update({
    where: { id: commentId },
    data: { resolved },
  });
  await logActivity({
    workspaceId: comment.page.workspaceId,
    actorId: user.id,
    action: "comment.resolved",
    targetType: "comment",
    targetId: commentId,
    meta: { pageId: comment.pageId, resolved },
  });
  return { ok: true, ...await refreshComments(comment.pageId,inlineRefresh) };
}

export async function deleteCommentAction(
  commentId: string,
  inlineRefresh?: boolean,
): Promise<Result> {
  const user = await requireUser();
  const comment = await prisma.comment.findUnique({
    where: { id: commentId },
    select: {
      id: true,
      pageId: true,
      suggestion: true,
      resolved: true,
      authorId: true,
      page: {
        select: {
          workspaceId: true,
          permissions: {
            where: { userId: user.id },
            select: { level: true },
            take: 1,
          },
        },
      },
    },
  });
  if (!comment) return { error: "Comment not found." };
  if (comment.suggestion && !comment.resolved) return { error: "Use the suggestion review controls." };
  const access = await getWorkspaceAccess(user.id, comment.page.workspaceId);
  if (!access) return { error: "No access." };
  const denied = await commentPermissionError({
    userId: user.id,
    pageId: comment.pageId,
    workspaceId: comment.page.workspaceId,
    role: access.role,
    permissions: comment.page.permissions,
  });
  if (denied) return { error: denied };
  const canModerate = pageCapabilitiesFromRelation(
    access.role,
    comment.page.permissions,
  ).edit;
  if (comment.authorId !== user.id && !canModerate) {
    return { error: "You can only delete your own comments." };
  }
  if (commentId === reasonId(comment.pageId)) {
    await prisma.$transaction(async tx => {
      await tx.comment.delete({ where: { id: commentId } });
      await mirrorReason(tx, comment.pageId, "");
    });
  } else {
    await prisma.comment.delete({ where: { id: commentId } });
  }
  await logActivity({
    workspaceId: comment.page.workspaceId,
    actorId: user.id,
    action: "comment.deleted",
    targetType: "comment",
    targetId: commentId,
    meta: { pageId: comment.pageId },
  });
  return { ok: true, ...await refreshComments(comment.pageId,inlineRefresh) };
}
