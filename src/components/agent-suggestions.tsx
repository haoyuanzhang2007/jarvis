"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ArrowRight,
  ChevronUp,
  ChevronDown,
  FileText,
  MoreHorizontal,
  X,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import type { AgentChange } from "@/lib/agent-changes";
import {
  suggestionPosition,
  suggestionState,
  type AgentSuggestion,
} from "@/lib/agent-suggestions";
import { diffText } from "@/lib/text-diff";
import { liveEditors, flushLivePages, syncAgentPages } from "@/lib/live-pages";
import { safeAction } from "@/lib/actions-client";
import { reviewAgentSuggestionsAction } from "@/server/actions/agent";
import { rangeFromAnchor } from "./editor/comment-anchor";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

type Decision = "accept" | "dismiss";
type Review = {
  workspaceId: string;
  threadId: string;
  messageId: string;
  suggestions: AgentSuggestion[];
  changes?: AgentChange[];
  slug: string;
  locale: string;
  busy?: boolean;
  refresh: () => Promise<void> | void;
};

function Difference({ item }: { item: AgentSuggestion }) {
  if (Math.max(item.find.length, item.text.length) <= 32) {
    return (
      <span className="review-phrase">
        <del>{item.find}</del>
        {item.text && (
          <>
            <ArrowRight aria-hidden />
            <ins>{item.text}</ins>
          </>
        )}
      </span>
    );
  }
  // Character diffs are useful for small corrections. A long rephrasing
  // reads better as two lines and should not allocate a large edit graph.
  const diff =
    item.find.length + item.text.length <= 600
      ? diffText(item.find, item.text)
      : [];
  if (
    !diff.length ||
    diff.length > 12 ||
    !diff.some((part) => part.op === "equal")
  ) {
    return (
      <>
        <del>{item.find}</del>
        {item.text && (
          <>
            <br />
            <ins>{item.text}</ins>
          </>
        )}
      </>
    );
  }
  return (
    <>
      {diff.map(({ op, text }, i) =>
        op === "equal" ? (
          <span key={i}>{text}</span>
        ) : op === "delete" ? (
          <del key={i}>{text}</del>
        ) : (
          <ins key={i}>{text}</ins>
        ),
      )}
    </>
  );
}

const mark = "latent-review-passage";
// The dev bundler does not yet parse the custom highlight pseudo-element.
// Keep the rule static and mount it only alongside an interactive review.
const markRule =
  "::highlight(latent-review-passage){background-color:#f5c45963;text-decoration:underline #e9b345}";
const noChanges: AgentChange[] = [];

export function AgentSuggestions({
  workspaceId,
  threadId,
  messageId,
  suggestions,
  changes = noChanges,
  slug,
  locale,
  busy,
  refresh,
}: Review) {
  const zh = locale.startsWith("zh");
  const [response, setResponse] = useState<{
    source: AgentSuggestion[];
    items: AgentSuggestion[];
    changes: AgentChange[];
  }>();
  const current = response?.source === suggestions ? response : undefined;
  const items = current?.items ?? suggestions;
  const receipts = current?.changes ?? changes;
  const pending = items.filter((s) => s.status === "pending");
  const [choice, choose] = useState<string>();
  const [loading, setLoading] = useState<Decision>();
  const [reviewed, showReviewed] = useState(false);
  const [failure, fail] = useState("");
  const inFlight = useRef(false);
  const card = useRef<HTMLElement>(null);
  const clear = useRef<() => void>(() => {});
  const item = pending.find((row) => row.id === choice) ?? pending[0];
  const index = pending.indexOf(item);
  const siblings = pending.filter((q) => q.pageId === item?.pageId);
  const disabled = !!loading || busy;
  const accepted = items.filter(
    (q) => suggestionState(q, receipts) === "accepted",
  ).length;

  // A CSS highlight can select the cited phrase without changing the editor
  // selection, splitting text nodes or contaminating a save or undo record.
  const locate = useCallback(
    (target: AgentSuggestion, scroll: boolean) => {
      clear.current();
      const editor = liveEditors.get(target.pageId)?.editor;
      if (!editor || editor.isDestroyed) return false;
      const { from } = suggestionPosition(target, items, receipts);
      const pos = rangeFromAnchor(editor.state.doc, {
        blockId: target.blockId,
        from,
        to: from + target.find.length,
        quote: target.find,
      });
      if (!pos) {
        if (scroll)
          toast.message(
            zh
              ? "这段原文已变化，请重新审阅。"
              : "The original text changed. Request another review.",
          );
        return true;
      }
      const first = editor.view.domAtPos(pos.from, 1);
      const last = editor.view.domAtPos(pos.to, -1);
      const range = document.createRange();
      range.setStart(first.node, first.offset);
      range.setEnd(last.node, last.offset);
      if (scroll) {
        const el =
          range.startContainer instanceof Element
            ? range.startContainer
            : range.startContainer.parentElement;
        el?.scrollIntoView({
          block: "center",
          inline: "nearest",
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "instant"
            : "smooth",
        });
      }
      if (typeof Highlight === "function" && CSS.highlights) {
        const paint = new Highlight(range);
        CSS.highlights.set(mark, paint);
        const reset = () => {
          if (CSS.highlights.get(mark) === paint) CSS.highlights.delete(mark);
          editor.off("update", reset);
          editor.off("destroy", reset);
        };
        editor.on("update", reset);
        editor.on("destroy", reset);
        clear.current = reset;
      }
      return true;
    },
    [items, receipts, zh],
  );
  useEffect(() => {
    const panel = card.current;
    if (
      item &&
      (panel?.matches(":hover") || panel?.contains(document.activeElement))
    )
      locate(item, false);
    return () => clear.current();
  }, [item, locate]);
  const inspect = (next: AgentSuggestion) => {
    fail("");
    choose(next.id);
  };

  const decide = async (action: Decision, all = false) => {
    if (inFlight.current || busy || !item) return;
    inFlight.current = true;
    setLoading(action);
    fail("");
    const accepting = action === "accept";
    try {
      if (accepting && !(await flushLivePages([item.pageId]))) {
        fail(
          zh
            ? "请先保存或恢复草稿。"
            : "Save or recover the draft before accepting.",
        );
        return;
      }
      const result = await safeAction(
        () =>
          reviewAgentSuggestionsAction(workspaceId, {
            threadId,
            messageId,
            action,
            ids: (all ? siblings : [item]).map((x) => x.id),
          }),
        { locale, retries: 0 },
      );
      if (!result.ok || "error" in result.value) {
        const message = !result.ok
          ? result.error
          : "error" in result.value
            ? result.value.error
            : "";
        fail(
          zh
            ? /locked/i.test(message)
              ? "页面已锁定，请先解锁。"
              : /page changed|passage|changed after/i.test(message)
                ? "正文已经变化，请让 AI 重新审阅。"
                : /already|review changed/i.test(message)
                  ? "这条建议已处理，请重新打开。"
                  : "未能处理建议，请重新打开后再试。"
            : message,
        );
        return;
      }
      clear.current();
      const value = result.value;
      setResponse({
        source: suggestions,
        items: value.suggestions,
        changes: value.changes,
      });
      const rest = value.suggestions.filter((q) => q.status === "pending");
      const next = rest[Math.min(index, rest.length - 1)];
      choose(next?.id);
      if (accepting && !(await syncAgentPages([value.pageId])))
        toast.message(
          zh
            ? "已采纳，当前草稿已保留。重新打开页面查看。"
            : "Edit accepted. Your draft is safe. Reopen the page to review.",
        );
      await refresh();
    } finally {
      setLoading(undefined);
      inFlight.current = false;
    }
  };
  const accept = zh ? "采纳" : "Accept",
    dismiss = zh ? "忽略" : "Dismiss";
  const prev = zh ? "上一条建议" : "Previous suggestion",
    next = zh ? "下一条建议" : "Next suggestion";
  const title = zh ? "修改建议" : "Suggested edits";
  const more = zh ? "更多审阅操作" : "More review actions";
  if (!items.length) return null;
  if (!item)
    return (
      <section className="agent-review review-finished" aria-label={title}>
        <button
          type="button"
          className="focus-ring review-total"
          aria-expanded={reviewed}
          onClick={() => showReviewed(!reviewed)}
        >
          <Check />
          <span>
            {zh
              ? `已审阅 ${items.length} 条 · 已采纳 ${accepted} 条`
              : `${items.length} reviewed · ${accepted} accepted`}
          </span>
          <ChevronDown />
        </button>
        {reviewed &&
          items.map((entry) => {
            const state = suggestionState(entry, receipts);
            return (
              <div className="review-history" key={entry.id}>
                <small>
                  {state === "undone"
                    ? zh
                      ? "已撤销"
                      : "Undone"
                    : state === "accepted"
                      ? zh
                        ? "已采纳"
                        : "Accepted"
                      : zh
                        ? "已忽略"
                        : "Dismissed"}
                </small>
                <div dir="auto">
                  <Difference item={entry} />
                </div>
              </div>
            );
          })}
      </section>
    );
  const href =
    "/w/" +
    encodeURIComponent(slug) +
    "/" +
    encodeURIComponent(item.pageId) +
    "#" +
    encodeURIComponent(item.blockId);
  return (
    <section
      className="agent-review"
      aria-label={title}
      aria-busy={!!loading}
      ref={card}
      onPointerEnter={() => locate(item, false)}
      onFocus={() => locate(item, false)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) clear.current();
      }}
      onPointerLeave={() => clear.current()}
    >
      <style>{markRule}</style>
      <header>
        <strong>{title}</strong>
        <span aria-live="polite">
          {index + 1} / {pending.length}
        </span>
        {pending.length > 1 && (
          <>
            <button
              type="button"
              className="shell-icon focus-ring"
              title={prev}
              aria-label={prev}
              disabled={disabled}
              onClick={() =>
                inspect(pending[(index + pending.length - 1) % pending.length])
              }
            >
              <ChevronUp />
            </button>
            <button
              type="button"
              className="shell-icon focus-ring"
              title={next}
              aria-label={next}
              disabled={disabled}
              onClick={() => inspect(pending[(index + 1) % pending.length])}
            >
              <ChevronDown />
            </button>
          </>
        )}
        {siblings.length > 1 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="shell-icon focus-ring"
                aria-label={more}
                title={more}
                disabled={disabled}
              >
                <MoreHorizontal />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void decide("accept", true)}>
                <Check />
                {zh
                  ? `采纳本页全部 ${siblings.length} 条`
                  : `Accept all ${siblings.length} on this page`}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void decide("dismiss", true)}>
                <X />
                {zh
                  ? `忽略本页全部 ${siblings.length} 条`
                  : `Dismiss all ${siblings.length} on this page`}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>
      <div className="review-detail" key={item.id}>
        <Link
          className="review-page focus-ring"
          prefetch={false}
          href={href}
          title={zh ? "定位到原文" : "Go to passage"}
          onClick={(e) => {
            if (!e.metaKey && !e.ctrlKey && !e.shiftKey && locate(item, true))
              e.preventDefault();
          }}
        >
          <FileText />
          <span>{item.title || (zh ? "无标题" : "Untitled")}</span>
        </Link>
        <div className="review-diff scrollbar-thin" dir="auto">
          <Difference item={item} />
        </div>
        {item.reason && <p dir="auto">{item.reason}</p>}
      </div>
      {failure && <p role="alert">{failure}</p>}
      <footer>
        <button
          type="button"
          className="focus-ring"
          disabled={disabled}
          onClick={() => void decide("dismiss")}
        >
          {loading === "dismiss" ? <Loader2 className="animate-spin" /> : <X />}
          {dismiss}
        </button>
        <button
          type="button"
          className="focus-ring"
          disabled={disabled}
          onClick={() => void decide("accept")}
        >
          {loading === "accept" ? (
            <Loader2 className="animate-spin" />
          ) : (
            <Check />
          )}
          {accept}
        </button>
      </footer>
    </section>
  );
}
