import type { Prisma } from "@prisma/client";
import { effectiveReplyAnchors } from "@/lib/discussion-agent";
import {
  groupEdits,
  translateSpans,
  type PassageEdit,
} from "@/lib/discussion-moves";
import {
  currentSpans,
  discussionIndex,
  storedMove,
  restoredSpans,
} from "@/lib/discussion-spans";
import { json, type Tx } from "../agent/common";

export const latestAnchorMove = {
  orderBy: { id: "desc" },
  take: 1,
  select: { spans: true },
} satisfies Prisma.CommentAnchorMoveFindManyArgs;

export type DocumentEdits = {
  pageId: string;
  before: unknown;
  after: unknown;
  edits: PassageEdit[];
};

/** Persist alongside the actual change, regardless of where it originated.
 * Only the validated article in this transaction may be projected. A reply,
 * resolve or reaction written later cannot invalidate the page's undo. */
export async function trackAnchorMoves(
  tx: Tx,
  changeId: string,
  edited: DocumentEdits,
) {
  const { pageId, before, after, edits } = edited;
  if (!edits.length) return;
  const roots = await tx.comment.findMany({
    where: {
      pageId,
      parentId: null,
      blockId: { not: null },
      anchorFrom: { not: null },
    },
    select: {
      id: true,
      blockId: true,
      anchorFrom: true,
      anchorTo: true,
      anchorRanges: true,
      quote: true,
      anchorMoves: latestAnchorMove,
      // Older versions tracked a direct replacement only on its own reply.
      replies: {
        where: { agentMessageId: { not: null } },
        orderBy: { createdAt: "desc" },
        select: { agent: true, agentMessage: { select: { meta: true } } },
      },
    },
  });
  if (!roots.length) return;
  const original = discussionIndex(before);
  const revised = discussionIndex(after);
  const groups = groupEdits(edits);
  const moves: Prisma.CommentAnchorMoveCreateManyInput[] = [];
  for (const root of roots) {
    const prior = root.replies.map((reply) =>
      effectiveReplyAnchors(reply.agent, reply.agentMessage?.meta, pageId),
    );
    const spans = currentSpans(original, root, prior);
    const moved = translateSpans(spans, original, revised, groups);
    if (moved)
      moves.push({
        commentId: root.id,
        changeId,
        spans: json(storedMove(original, revised, spans, moved)),
      });
  }
  if (moves.length) await tx.commentAnchorMove.createMany({ data: moves });
}

type HistoricalRoot = {
  id: string;
  blockId: string | null;
  anchorMoves: { changeId: string | null; spans: unknown }[];
};

/** Add the relevant projection to the restore transaction. Never rewrite
 * the original note, its messages, or an undo receipt. A deleted discussion
 * cannot acquire new anchors because of the comment foreign key. */
export function restoreAnchorMoves(
  content: unknown,
  roots: HistoricalRoot[] = [],
) {
  if (!roots.length) return [];
  const index = discussionIndex(content);
  const rows: Prisma.CommentAnchorMoveCreateManyInput[] = [];
  for (const { id, blockId, anchorMoves } of roots) {
    if (!blockId) continue;
    const match = restoredSpans(index, blockId, anchorMoves);
    if (match)
      rows.push({
        commentId: id,
        changeId: match.changeId,
        spans: json(match.spans),
      });
  }
  return rows;
}
