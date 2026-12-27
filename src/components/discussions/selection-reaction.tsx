"use client";

import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import type { CommentRequest } from "@/lib/editor-events";
import { reactionOnly } from "@/lib/discussions";
import { flushLivePages } from "@/lib/live-pages";
import {
  addCommentAction,
  toggleCommentReactionAction,
} from "@/server/actions/comments";
import type { CommentNode } from "../comment-panel";
import { notifyDiscussion, useDiscussion } from "./client";
import { commentRange } from "./comment-range";

const Grid = dynamic(
  () => import("../page-decoration-picker").then((mod) => mod.DecorationGrid),
  {
    loading: () => <div role="progressbar" className="disc-reaction-loading" />,
  },
);

export function SelectionReaction({
  anchor,
  comments,
  onSent,
}: {
  anchor: CommentRequest;
  comments: CommentNode[];
  onSent: () => void;
}) {
  const { workspaceId, pageId, viewer, zh, locale, receive, refresh, stale } =
    useDiscussion();
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  async function pick(emoji: string) {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    try {
      if (!(await flushLivePages([pageId]))) {
        toast.error(
          zh
            ? "请先保存或恢复草稿。"
            : "Save or recover the pending draft first.",
        );
        return;
      }
      const spans = anchor.spans;
      if (!spans?.length || (anchor.bounds && !anchor.bounds())) {
        toast.error(
          zh
            ? "原文已变更，请重新选择。"
            : "The selected text changed. Select it again.",
        );
        return;
      }
      const match = comments.find(
        (thread) =>
          reactionOnly(thread) &&
          !thread.resolved &&
          !stale.has(thread.id) &&
          thread.anchorState !== "stale" &&
          thread.anchorState !== "missing" &&
          thread.spans?.length === spans.length &&
          thread.spans.every(
            (span, i) =>
              span.blockId === spans[i].blockId &&
              span.from === spans[i].from &&
              span.to === spans[i].to &&
              span.quote === spans[i].quote,
          ),
      );
      const response = await safeAction(
        async () => {
          if (match)
            return toggleCommentReactionAction(match.id, emoji, !!receive);
          return addCommentAction({
            pageId,
            body: emoji,
            reactionOnly: true,
            inlineRefresh: !!receive,
            ...commentRange(anchor),
          });
        },
        { locale, retries: 0 },
      );
      if (!response.ok) return void toast.error(response.error);
      if ("error" in response.value)
        return void toast.error(response.value.error);
      if (response.value.snapshot) receive?.(response.value.snapshot);
      refresh();
      notifyDiscussion(pageId, false);
      onSent();
    } finally {
      sending.current = false;
      setPending(false);
    }
  }
  return (
    <div className="disc-reaction-grid" aria-busy={pending}>
      <Grid
        mode="emoji"
        workspaceId={workspaceId}
        locale={locale}
        value={null}
        reactionUser={viewer.id}
        select={(value) => void pick(value)}
      />
    </div>
  );
}
