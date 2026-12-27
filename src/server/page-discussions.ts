import { readReview } from "@/lib/review-diff";
import type { Prisma } from "@prisma/client";
import { latestAnchorMove } from "./discussions/anchor-moves";
import { groupReactions } from "@/lib/comments";
import { commentAnchorState } from "@/lib/comment-anchors";
import type { CommentNode } from "@/components/comment-panel";
import {
  effectiveReplyAnchors,
  readAnswer,
  readAssignment,
  type DiscussionAgent,
} from "@/lib/discussion-agent";
import {
  currentSpans,
  discussionIndex,
  originalSpans,
} from "@/lib/discussion-spans";
import { readSteps } from "@/lib/agent-progress";
import { parseDecision } from "@/lib/codex-routing";
import type { AgentChange } from "@/lib/agent-changes";

const entry = {
  author: { select: { id: true, name: true, avatarUrl: true } },
  reactions: { select: { emoji: true, userId: true } },
} as const;
export const discussionQuery = {
  where: { parentId: null },
  orderBy: { createdAt: "asc" },
  include: {
    ...entry,
    anchorMoves: latestAnchorMove,
    replies: {
      orderBy: { createdAt: "asc" },
      include: {
        ...entry,
        agentMessage: {
          select: {
            id: true,
            threadId: true,
            role: true,
            meta: true,
            thread: { select: { createdById: true, pageId: true } },
          },
        },
      },
    },
  },
} satisfies Prisma.CommentFindManyArgs;
type Row = Prisma.CommentGetPayload<{
  include: typeof discussionQuery.include;
}>;
function projection(
  row: Row | Row["replies"][number],
  userId: string,
): DiscussionAgent | undefined {
  if (row.authorId !== userId) return;
  const task = readAssignment(row.agent);
  if (task) return task;
  const reply = readAnswer(row.agent);
  if (!reply) return;
  const message = "agentMessage" in row && row.agentMessage;
  if (
    !message ||
    message.role !== "assistant" ||
    message.id !== reply.messageId ||
    message.threadId !== reply.threadId ||
    message.thread.createdById !== userId ||
    message.thread.pageId !== row.pageId
  ) {
    return { ...reply, threadId: "", messageId: "" };
  }
  const meta = message.meta as Record<string, unknown> | null;
  const changes = Array.isArray(meta?.changes)
    ? meta.changes.filter(
        (change): change is AgentChange =>
          !!change &&
          typeof change.id === "string" &&
          typeof change.tool === "string" &&
          typeof change.label === "string",
      )
    : [];
  return {
    ...reply,
    log: {
      decision: parseDecision(meta?.decision),
      steps: readSteps(meta?.steps),
      changes,
      ...(meta?.provider === "codex" &&
      !meta.interrupted &&
      Array.isArray(meta.suggestions)
        ? { suggestions: meta.suggestions }
        : {}),
      elapsedMs: typeof meta?.elapsedMs === "number" ? meta.elapsedMs : 0,
    },
  };
}
export function pageDiscussions(
  page: { content: unknown; comments: Row[] },
  userId: string,
) {
  const index = page.comments.some((c) => c.blockId)
    ? discussionIndex(page.content)
    : new Map();
  const comments: CommentNode[] = page.comments.map((c) => {
    const alternatives = c.replies
      .slice()
      .reverse()
      .map((r) =>
        effectiveReplyAnchors(r.agent, r.agentMessage?.meta, c.pageId),
      );
    const spans = currentSpans(index, c, alternatives);
    const primary = spans[0];
    const original =
      originalSpans(c)
        .map((s) => s.quote)
        .join("\n") || c.quote;
    const quote = primary
      ? spans.map((item) => item.quote).join("\n")
      : original;
    const anchorState = primary
      ? "valid"
      : c.blockId &&
          (c.anchorRanges || c.anchorMoves?.length) &&
          index.has(c.blockId)
        ? "stale"
        : commentAnchorState({
            blockId: c.blockId,
            blockText: c.blockId ? (index.get(c.blockId)?.text ?? null) : null,
            from: c.anchorFrom,
            to: c.anchorTo,
            quote: c.quote,
          });
    return {
      id: c.id,
      ...(c.suggestion ? { suggestion: readReview(c.suggestion) } : {}),
      body: c.body,
      quote,
      blockId: c.blockId,
      propertyId: c.propertyId,
      ...(original && primary && original !== quote
        ? { originalQuote: original }
        : {}),
      anchorFrom: primary?.from ?? c.anchorFrom,
      anchorTo: primary?.to ?? c.anchorTo,
      anchorState,
      spans,
      resolved: c.resolved,
      createdAt: c.createdAt.toISOString(),
      author: c.author,
      agent: projection(c, userId),
      reactions: groupReactions(c.reactions, userId),
      replies: c.replies.map((r) => ({
        id: r.id,
        body: r.body,
        createdAt: r.createdAt.toISOString(),
        author: r.author,
        agent: projection(r, userId),
        reactions: groupReactions(r.reactions, userId),
      })),
    };
  });
  const commentAnchors = comments.flatMap<
    { commentId: string } & (
      | { photo: true; blockId: string }
      | ({ relocate: true } & import("@/lib/discussion-spans").DiscussionSpan)
    )
  >((c) => {
    if (c.resolved) return [];
    if (c.blockId && index.get(c.blockId)?.photoPath)
      return [{ commentId: c.id, blockId: c.blockId, photo: true }];
    return (c.spans ?? []).map((span) => ({
      commentId: c.id,
      relocate: true,
      ...span,
    }));
  });
  return { comments, commentAnchors };
}
export type PageDiscussions = ReturnType<typeof pageDiscussions> & {
  canComment: boolean;
  currentUserId: string;
};
