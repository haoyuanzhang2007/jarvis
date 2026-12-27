"use client";

import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { describeReview, type ReviewSummary } from "@/lib/review-diff";
import type { Suggestion } from "@/lib/suggestions";
import type { Review } from "./review-store";
import { useDiscussion } from "./client";
import { Avatar } from "../ui/avatar";

export function ReviewButtons({ change, locked, threadId }: {
  change: ReviewSummary;
  locked?: boolean;
  threadId?: string;
}) {
  const { zh, review, resolved } = useDiscussion();
  if (change.decision || !review || !review.pending.some(item => item.id === change.key)) return null;
  const { editor } = review;
  const accept = zh ? "接受建议" : "Accept suggestion";
  const reject = zh ? "拒绝建议" : "Reject suggestion";
  function respond(yes: boolean) {
    if (editor.isDestroyed || !editor.isEditable) return;
    const ok = yes ? editor.commands.acceptSuggestion(change.key) : editor.commands.rejectSuggestion(change.key);
    if (ok && threadId) resolved(threadId, true);
    else if (!ok) toast.error(zh ? "无法应用这条建议，请检查原文。" : "Could not apply this suggestion. Check the original block.");
  }
  return (
    <>
      <button className="shell-icon focus-ring" type="button" disabled={locked} aria-label={accept} title={accept} onClick={() => respond(true)}>
        <Check />
      </button>
      <button className="shell-icon focus-ring" type="button" disabled={locked} aria-label={reject} title={reject} onClick={() => respond(false)}>
        <X />
      </button>
    </>
  );
}

export function ReviewCaption({ change }: { change: ReviewSummary }) {
  const { zh } = useDiscussion();
  if (change.kind === "format") return zh ? "调整格式或区块内容" : "Change formatting or block content";
  if (change.kind === "insert") return zh ? "添加区块" : "Add a block";
  if (change.kind === "delete") return zh ? "删除区块" : "Delete a block";
  return (
    <span className="disc-review-diff" dir="auto">
      {change.removed && change.added ?
        <>{zh ? "替换 " : "Replace "}<del>“{change.removed}”</del>{zh ? " 为 " : " with "}<ins>“{change.added}”</ins></> :
        change.removed ?
          <>{zh ? "删除 " : "Delete "}<del>“{change.removed}”</del></> :
          <>{zh ? "添加 " : "Add "}<ins>“{change.added}”</ins></>}
    </span>
  );
}

/** Lightweight preview for the interval before the first server write. */
export function SuggestedEdit({ item, review }: { item: Suggestion; review: Review }) {
  const { zh, viewer } = useDiscussion();
  const change = describeReview(item);
  function locate() {
    if (review.editor.isDestroyed) return;
    review.editor.view.dom.querySelector('[data-suggestion-id="' + CSS.escape(item.id) + '"]')
      ?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  return (
    <article className="disc-review" data-review-id={item.id}>
      <div className="disc-author">
        <Avatar user={viewer} size={24} alt="" />
        <strong>{viewer.name}</strong>
        <div className="disc-review-actions"><ReviewButtons change={change} /></div>
      </div>
      <button className="focus-ring" type="button" onClick={locate} aria-label={zh ? "定位到建议" : "Show suggestion in page"}>
        <ReviewCaption change={change} />
      </button>
    </article>
  );
}
