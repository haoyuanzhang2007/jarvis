"use client";
import dynamic from "next/dynamic";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChevronDown,
  CornerDownRight,
  Ellipsis,
  Link,
  MessageSquare,
  PenLine,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { ReviewButtons, ReviewCaption } from "./suggestion";
import { DiscussionTime } from "./time";
import { safeAction } from "@/lib/actions-client";
import {
  deleteCommentAction,
  resolveCommentAction,
} from "@/server/actions/comments";
import { CommentReactions } from "../comment-reactions";
import { openDiscussions, reactionOnly } from "@/lib/discussions";
import type { CommentNode } from "../comment-panel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { DiscussionAgentAvatar } from "../custom-agents-context";
import { Avatar } from "../ui/avatar";
import { CommentBody, CommentExcerpt } from "./comment-text";
import { Composer } from "./composer";
import {
  isActive,
  notifyDiscussion,
  useDiscussion,
  type Entry,
} from "./client";

const AgentReply = dynamic(() => import("./agent").then((m) => m.AgentReply), {
  loading: () => null,
});
const Working = dynamic(() => import("./agent").then((m) => m.Working), {
  loading: () => null,
});

export function latest(item: CommentNode) {
  return item.replies.at(-1)?.createdAt ?? item.createdAt;
}
export function activeRequest(thread: CommentNode) {
  return [thread, ...thread.replies].find((row) => {
    const job = row.agent;
    return (
      job?.kind === "request" &&
      (job.status === "running" ||
        (job.status === "queued" && isActive(job.id)))
    );
  });
}

function ResolveAction({
  root,
  disabled = false,
}: {
  root: CommentNode;
  disabled?: boolean;
}) {
  const { locale, zh, refresh, pageId, resolved, receive } = useDiscussion();
  const [busy, setBusy] = useState(false);
  async function resolve(done: boolean) {
    if (busy) return;
    setBusy(true);
    const out = await safeAction(
      () => resolveCommentAction(root.id, done, !!receive),
      {
        locale,
        retries: 0,
      },
    );
    setBusy(false);
    if (!out.ok) {
      toast.error(out.error);
      return;
    }
    if ("error" in out.value) {
      toast.error(out.value.error);
      return;
    }
    if (out.value.snapshot) receive?.(out.value.snapshot);
    resolved(root.id, done);
    refresh();
    notifyDiscussion(pageId, false);
    if (done)
      toast.success(zh ? "讨论已解决" : "Discussion resolved", {
        action: {
          label: zh ? "重新打开" : "Reopen",
          onClick: () => void resolve(false),
        },
      });
  }
  const label = root.resolved
    ? zh
      ? "重新打开"
      : "Reopen"
    : zh
      ? "解决讨论"
      : "Resolve discussion";
  return (
    <button
      type="button"
      className="shell-icon focus-ring"
      title={label}
      data-comment-trigger
      aria-label={label}
      disabled={busy || disabled || !!activeRequest(root)}
      onClick={() => void resolve(!root.resolved)}
    >
      {root.resolved ? <RotateCcw /> : <Check />}
    </button>
  );
}

function Message({
  item,
  root,
  reply,
  quickReply,
  quote,
  preview = false,
  tools = true,
}: {
  item: Entry;
  root: CommentNode;
  reply: () => void;
  quickReply?: boolean;
  preview?: boolean;
  tools?: boolean;
  quote?: string;
}) {
  const {
    viewer,
    zh,
    slug,
    workspaceId,
    locale,
    pageId,
    canComment,
    jump,
    refresh,
    receive,
    read,
    unread,
    marked,
    muted,
    markUnread,
    muteReplies,
  } = useDiscussion();
  const [edit, setEdit] = useState(false);
  // Let the menu release its focus trap before mounting the text field.
  // Otherwise the trigger can take the first keystrokes from a new edit.
  const afterMenu = useRef<(() => void) | null>(null);
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const isRoot = item.id === root.id;
  const change = isRoot ? root.suggestion : undefined;
  const answer = item.agent?.kind === "reply" ? item.agent : null;
  const job = item.agent?.kind === "request" ? item.agent : null;
  const locked = !!activeRequest(root);
  const mine = item.author.id === viewer.id && canComment;
  const name = answer?.name ?? item.author.name;
  const unseen = unread.has(item.id);
  const pinnedUnread = marked.has(item.id);
  const threadUnread = unseen || (isRoot && root.replies.some(r => unread.has(r.id)));
  const silent = muted.has(root.id);
  const canMark = isRoot && !root.resolved;
  const canEdit = mine && !change && !item.agent && !!item.body;
  const canRemove = mine && (!change || root.resolved);
  const canMute = !root.resolved && !reactionOnly(root);
  function savePreference(saved: boolean) {
    if (!saved) toast.error(zh ? "无法在此设备保存设置" : "Could not save this preference on this device.");
  }
  useEffect(() => {
    if (preview || !unseen || pinnedUnread || !ref.current) return;
    let visible = false;
    let timer = 0;
    function mark() {
      clearTimeout(timer);
      if (visible && document.visibilityState === "visible")
        timer = window.setTimeout(() => read(item.id), 450);
    }
    const watcher = new IntersectionObserver((entries) => {
      visible = entries[0].isIntersecting;
      mark();
    });
    watcher.observe(ref.current);
    document.addEventListener("visibilitychange", mark);
    return () => {
      watcher.disconnect();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", mark);
    };
  }, [item.id, unseen, pinnedUnread, read, preview]);
  async function destroy() {
    if (busy) return;
    setBusy(true);
    const out = await safeAction(
      () => deleteCommentAction(item.id, !!receive),
      {
        locale,
        retries: 0,
      },
    );
    setBusy(false);
    if (!out.ok) toast.error(out.error);
    else if ("error" in out.value) toast.error(out.value.error);
    else {
      if (out.value.snapshot) receive?.(out.value.snapshot);
      refresh();
      notifyDiscussion(pageId, false);
    }
  }
  async function copy() {
    const url = new URL(
      "/w/" + encodeURIComponent(slug) + "/" + encodeURIComponent(pageId),
      location.origin,
    );
    url.searchParams.set("comment", item.id);
    try {
      await navigator.clipboard.writeText(url.href);
      toast.success(zh ? "已复制评论链接" : "Comment link copied");
    } catch {
      toast.error(zh ? "无法复制链接" : "Could not copy this link.");
    }
  }
  const hasReactions = !!item.reactions?.length;
  const onSnapshot = receive
    ? (snapshot: Parameters<typeof receive>[0]) => {
        receive(snapshot);
        notifyDiscussion(pageId, false);
      }
    : undefined;
  if (preview && reactionOnly(root)) {
    return canComment ? (
      <CommentReactions
        onSnapshot={onSnapshot}
        chipsOnly
        commentId={item.id}
        reactions={item.reactions ?? []}
        locale={locale}
        userId={viewer.id}
      />
    ) : (
      item.reactions?.map((row) => (
        <span key={row.emoji}>
          {row.emoji} {row.count}
        </span>
      ))
    );
  }
  return (
    <>
      <div
        ref={ref}
        className="disc-entry"
        data-disc-message={item.id}
        data-review-id={change?.key}
        data-disc-unread={unseen || undefined}
      >
        <div className="disc-author">
          {answer ? (
            <DiscussionAgentAvatar id={answer.agentId} />
          ) : (
            <Avatar user={item.author} size={24} alt="" />
          )}
          <strong title={name}>{name}</strong>
          {isRoot && root.blockId ? (
            <button
              type="button"
              className="disc-time-link focus-ring"
              aria-label={zh ? "在讨论侧栏中打开" : "Open in discussions"}
              onClick={() => openDiscussions(pageId, root.id)}
            >
              <DiscussionTime at={item.createdAt} locale={locale} compact />
            </button>
          ) : <DiscussionTime at={item.createdAt} locale={locale} compact />}
          {unseen && (
            <span className="disc-unread" aria-label={zh ? "未读" : "Unread"} />
          )}
          {isRoot && root.resolved && (
            <span className="disc-done">
              <CheckCircle2 />
              {change?.decision === "accepted" ? (zh ? "已接受" : "Accepted")
                : change?.decision === "rejected" ? (zh ? "已拒绝" : "Rejected")
                : change?.decision === "withdrawn" ? (zh ? "已撤回" : "Withdrawn")
                : zh ? "已解决" : "Resolved"}
            </span>
          )}
          {tools && (
            <div className="disc-actions">
              {change && !root.resolved && (
                <ReviewButtons change={change} threadId={root.id} locked={locked || busy} />
              )}
              {!change && quickReply && canComment && (
                <button
                  type="button"
                  className="shell-icon focus-ring"
                  aria-label={zh ? "回复" : "Reply"}
                  title={zh ? "回复" : "Reply"}
                  onClick={reply}
                >
                  <CornerDownRight />
                </button>
              )}
              {canComment && !hasReactions && (
                <CommentReactions
                  onSnapshot={onSnapshot}
                  compact
                  commentId={item.id}
                  reactions={item.reactions ?? []}
                  locale={locale}
                  userId={viewer.id}
                />
              )}
              {isRoot && !change && canComment && !reactionOnly(root) && (
                <ResolveAction root={root} disabled={busy} />
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="shell-icon focus-ring"
                    aria-label={zh ? "评论选项" : "Comment options"}
                  >
                    <Ellipsis />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  alignOffset={-2}
                  sideOffset={2}
                  className="disc-comment-menu"
                  onCloseAutoFocus={(e) => {
                    const proceed = afterMenu.current;
                    if (!proceed) return;
                    afterMenu.current = null;
                    e.preventDefault();
                    proceed();
                  }}
                >
                  {canMark && (
                    <DropdownMenuItem onSelect={() => savePreference(markUnread(root, !threadUnread))}>
                      {threadUnread ? <Check /> : (
                        <svg viewBox="0 0 16 16" fill="none" aria-hidden>
                          <path d="M9 2H3.25a1.5 1.5 0 0 0-1.5 1.5v9a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5V7"
                            stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
                          <circle cx="13.5" cy="2.5" r="2.5" fill="currentColor" />
                        </svg>
                      )}
                      {threadUnread ? (zh ? "标为已读" : "Mark as read") : (zh ? "标为未读" : "Mark as unread")}
                    </DropdownMenuItem>
                  )}
                  {canEdit && (
                    <DropdownMenuItem
                      aria-label={zh ? "编辑评论" : "Edit comment"}
                      onSelect={() => {
                        afterMenu.current = () => setEdit(true);
                      }}
                    >
                      <PenLine />
                      {zh ? "编辑" : "Edit"}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => void copy()}>
                    <Link />
                    {zh ? "复制链接" : "Copy link"}
                  </DropdownMenuItem>
                  {(canMute || canRemove) && <DropdownMenuSeparator />}
                  {canMute && (
                    <DropdownMenuItem onSelect={() => savePreference(muteReplies(root, !silent))}>
                      {silent ? <Bell /> : <BellOff />}
                      {silent ? (zh ? "取消静音" : "Unmute replies") : (zh ? "静音回复" : "Mute replies")}
                    </DropdownMenuItem>
                  )}
                  {canRemove && (
                    <DropdownMenuItem
                      disabled={locked}
                      data-command="delete"
                      onSelect={() => {
                        afterMenu.current = () => setRemove(true);
                      }}
                    >
                      <Trash2 />
                      {zh ? "删除" : "Delete"}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </div>
        {isRoot && !change && quote && (
          <button
            type="button"
            className="disc-passage focus-ring"
            title={quote}
            dir="auto"
            onClick={() => jump(root)}
          >
            {quote}
          </button>
        )}
        {change ? (
          <div className="disc-body"><ReviewCaption change={change} /></div>
        ) : edit ? (
          <Composer
            edit={item}
            dismiss={() => setEdit(false)}
            onSent={() => setEdit(false)}
          />
        ) : !item.body ? null : preview ? (
          <div className="disc-body margin-excerpt" dir="auto">
            <CommentExcerpt body={item.body} target={job?.name} />
          </div>
        ) : answer ? (
          <AgentReply answer={answer} body={item.body} />
        ) : (
          <CommentBody
            body={item.body}
            slug={slug}
            locale={locale}
            workspaceId={workspaceId}
            className="disc-body"
            target={job?.name}
          />
        )}
        {!canComment && hasReactions && (
          <div className="disc-reactions">
            {item.reactions?.map((row) => (
              <span key={row.emoji}>
                {row.emoji} {row.count}
              </span>
            ))}
          </div>
        )}
        {canComment && hasReactions && (
          <div className="disc-reactions">
            <CommentReactions
              onSnapshot={onSnapshot}
              compact
              commentId={item.id}
              reactions={item.reactions ?? []}
              locale={locale}
              userId={viewer.id}
            />
          </div>
        )}
        {remove && (
          <div className="disc-remove" role="alert">
            <span>
              {isRoot && root.replies.length
                ? zh
                  ? "删除整条讨论？"
                  : "Delete this entire discussion?"
                : zh
                  ? "删除这条评论？"
                  : "Delete this comment?"}
            </span>
            <button
              type="button"
              className="focus-ring"
              onClick={() => setRemove(false)}
            >
              {zh ? "取消" : "Cancel"}
            </button>
            <button
              type="button"
              className="focus-ring"
              disabled={busy}
              onClick={() => void destroy()}
            >
              {zh ? "删除" : "Delete"}
            </button>
          </div>
        )}
      </div>
      {job &&
        job.status !== "done" &&
        (preview ? (
          <div className="margin-progress" role="status">
            {job.status === "running" || job.status === "queued"
              ? job.name + (zh ? " 正在处理…" : " is working…")
              : zh
                ? "查看任务状态"
                : "View task status"}
          </div>
        ) : (
          <Working job={job} rootId={root.id} commentId={item.id} resolved={root.resolved} />
        ))}
    </>
  );
}

export function Thread({
  thread,
  placement,
  active = false,
  reveal = false,
  focus = false,
  openPreview,
  previewLabel,
  inMargin = false,
}: {
  thread: CommentNode;
  placement: "page" | "card" | "panel" | "margin";
  openPreview?: () => void;
  previewLabel?: string;
  inMargin?: boolean;
  active?: boolean;
  reveal?: boolean;
  focus?: boolean;
}) {
  const { zh, canComment, highlight, jump, stale, unread } = useDiscussion();
  const [showField, setShowField] = useState(focus);
  const [folded, fold] = useState<boolean>();
  const [expanded, setExpanded] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  const busy = !!activeRequest(thread);
  const changed = !thread.suggestion && (
    thread.anchorState === "stale" ||
    thread.anchorState === "missing" ||
    stale.has(thread.id));
  const preview = placement === "margin";
  const panel = placement === "panel";
  const count = thread.replies.length;
  const canFold = panel && count > 0 && !busy;
  const visible = !canFold || showField || reveal ||
    !(folded ?? !(active || thread.replies.some(reply => unread.has(reply.id))));
  const foldLabel = visible
    ? zh ? "收起回复" : count === 1 ? "Hide reply" : "Hide replies"
    : zh ? "查看回复" : count === 1 ? "View reply" : "View replies";
  // Defer menu and picker creation for off-screen notes. Opening a card
  // with Tab should expose the same actions as hovering with the mouse.
  const [tools, revealTools] = useState(!preview);
  const clipped =
    !expanded &&
    !active &&
    (placement === "page" || preview) &&
    thread.replies.length > 3 &&
    !busy;
  const reply = () => {
    if (openPreview) return openPreview();
    if (panel) fold(false);
    setShowField(true);
    requestAnimationFrame(() =>
      field.current?.querySelector("textarea")?.focus({ preventScroll: true }),
    );
  };
  const card = placement === "card";
  const reaction = reactionOnly(thread);
  const quote =
    thread.quote ||
    (thread.propertyId
      ? zh
        ? "数据库属性"
        : "Database property"
      : thread.blockId
        ? zh
          ? "内容块"
          : "Block"
        : zh
          ? "页面评论"
          : "Page comment");
  const answers = (
    <>
      {(clipped ? thread.replies.slice(-1) : thread.replies).map((item) => (
        <Fragment key={item.id}>
          <Message
            item={item}
            root={thread}
            reply={reply}
            preview={preview}
            tools={tools}
            quickReply={
              !reaction && !card && !preview && !busy && !thread.resolved
            }
          />
        </Fragment>
      ))}
      {!reaction &&
        !thread.resolved &&
        canComment &&
        !busy &&
        (showField || card || (panel && !!count)) && (
          <div className="disc-reply" ref={field}>
            <Composer
              thread={thread}
              placeholder={
                card && !inMargin
                  ? zh
                    ? "添加评论"
                    : "Add a comment"
                  : undefined
              }
              focus={showField}
              onSent={() => setShowField(false)}
              dismiss={card ? undefined : () => setShowField(false)}
            />
          </div>
        )}
    </>
  );
  return (
    <article
      className="disc-thread"
      data-thread-id={thread.id}
      data-reaction={reaction || undefined}
      data-active={active || undefined}
      data-place={placement}
      onPointerEnter={() => {
        if (!tools) revealTools(true);
        if (!preview) highlight(thread.id);
      }}
      onFocusCapture={tools ? undefined : () => revealTools(true)}
      onPointerLeave={preview ? undefined : () => highlight(null)}
      onClick={
        placement === "panel" || preview
          ? (event) => {
              if (
                !(event.target instanceof Element) ||
                !event.currentTarget.contains(event.target) ||
                event.target.closest(
                  "a,button,input,textarea,[role=button],.disc-compose,.disc-remove,summary",
                ) ||
                (!preview && !window.getSelection()?.isCollapsed)
              )
                return;
              if (openPreview) return openPreview();
              jump(thread);
              if (!reaction && canComment && !thread.resolved && !busy) reply();
            }
          : undefined
      }
    >
      {preview && !reaction && (
        <button
          type="button"
          className="sr-only margin-open"
          aria-label={previewLabel}
          onClick={openPreview}
        />
      )}
      {!preview &&
        (changed || (placement === "panel" && !!thread.propertyId)) && (
          <button
            className="disc-quote focus-ring"
            type="button"
            onClick={() => jump(thread)}
            title={thread.originalQuote ?? quote}
          >
            <span>{quote}</span>
            {changed && (
              <small>
                {thread.anchorState === "missing"
                  ? zh
                    ? "原区块已移除"
                    : "Block removed"
                  : zh
                    ? "原文已变更"
                    : "Text changed"}
              </small>
            )}
          </button>
        )}
      <Message
        item={thread}
        root={thread}
        reply={reply}
        preview={preview}
        tools={tools}
        quickReply={!reaction && !card && !preview && !busy && !thread.resolved}
        quote={
          (card || placement === "panel") && !changed && thread.blockId
            ? (thread.originalQuote ?? thread.quote ?? undefined)
            : undefined
        }
      />
      {clipped && (
        <button
          type="button"
          className="disc-earlier focus-ring"
          onClick={openPreview ?? (() => setExpanded(true))}
        >
          <MessageSquare />
          {zh
            ? "查看之前的 " + (thread.replies.length - 1) + " 条回复"
            : "Show " + (thread.replies.length - 1) + " earlier replies"}
        </button>
      )}
      {canFold && (
        <button
          type="button" className="disc-fold focus-ring"
          aria-expanded={visible}
          onClick={() => {
            setShowField(false);
            fold(visible);
          }}
        >
          <span aria-hidden="true">{visible ? <ChevronDown /> : count}</span>
          {foldLabel}
        </button>
      )}
      {visible && (panel ? <div className="disc-answers">{answers}</div> : answers)}
    </article>
  );
}
