"use client";

import { reasonId, type ShelfDiscussion } from "@/lib/shelf";
import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import dynamic from "next/dynamic";
import { COLUMN_COMMENT, type ColumnRequest } from "../database/cell-comment";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import { useRouter } from "next/navigation";
import { MessageSquare, X } from "lucide-react";
import { toast } from "sonner";
import { SelectionReaction } from "./selection-reaction";
import { reactionOnly, DISCUSSION_EVENT, FOCUS_DISCUSSIONS } from "@/lib/discussions";
import {
  COMMENT_EVENT,
  COMMENT_ANCHOR_STATE_EVENT,
  COMMENT_JUMP_EVENT,
  COMMENT_JUMP_READY,
  type CommentAnchorStateRequest,
  type CommentRequest,
} from "@/lib/editor-events";
import { threadForMention } from "@/lib/discussion-agent";
import { liveEditors } from "@/lib/live-pages";
import {
  MAX_DISCUSSION_CHARS,
  MAX_DISCUSSION_BLOCKS,
} from "@/lib/discussion-spans";
import { RecentDiscussions, DiscussionTools } from "./recent";
import { matchesDiscussion, matchesReview, allDiscussions } from "@/lib/discussion-filter";
import { describeReview, reviewText } from "@/lib/review-diff";
import { SuggestedEdit } from "./suggestion";
import {
  DiscussionButton,
  DiscussionMargin,
  CommentFloat,
  DiscussionPane,
} from "../inline-comments";
import type { CommentAuthor, CommentNode } from "../comment-panel";
import { Thread, latest } from "./thread";
import { usePageDiscussionDisplay, useCommentNotifications } from "./display";
import { useDiscussionDocument } from "./document";
import { Avatar } from "../ui/avatar";
import { useDiscussionReading } from "./reading";
import { Composer } from "./composer";
import { Scope, subscribeToReplies, type DiscussionScope } from "./client";

const CellThread = dynamic(
  () => import("./property").then((module) => module.CellThread),
  { ssr: false },
);
const ReasonAction = dynamic(() => import("../shelf/reason").then(m => m.ReasonAction), { ssr:false });
type Props = ComponentProps<typeof import("../comment-panel").CommentPanel> & {
  workspaceId: string;
  viewer?: CommentAuthor;
  recordPage?: boolean;
  saved?: ShelfDiscussion;
};
type Surface = {
  anchor: CommentRequest;
  threadId?: string;
  wholeBlock?: boolean;
  overlap?: string[];
  opener?: HTMLElement;
};
const emptyIds = new Set<string>();
const parentOf = (comments: CommentNode[], id?: string) =>
  (id &&
    comments.find((c) => c.id === id || c.replies.some((r) => r.id === id))) ||
  undefined;
const newest = (comments: CommentNode[]) =>
  [...comments]
    .sort((a, b) => latest(b).localeCompare(latest(a)))
    .map((c) => c.id);
function passageBounds(pageId:string,id:string){
  const escaped=CSS.escape(id);
  return document.querySelector<HTMLElement>(
    `[data-editor-page="${CSS.escape(pageId)}"] :is([data-comment-id="${escaped}"],[data-comment-ids~="${escaped}"])`,
  )?.getBoundingClientRect()??null;
}
function suggestionNode(pageId: string, key: string) {
  const editor = liveEditors.get(pageId)?.editor;
  if (!editor || editor.isDestroyed) return null;
  return editor.view.dom.querySelector<HTMLElement>('[data-suggestion-id="' + CSS.escape(key) + '"]');
}

function threadAnchor(
  pageId: string,
  thread: CommentNode,
  wholeBlock = false,
): CommentRequest {
  return {
    pageId,
    blockId: thread.blockId ?? undefined,
    propertyId: thread.propertyId ?? undefined,
    bounds: wholeBlock
      ? undefined
      : thread.suggestion
        ? () => suggestionNode(pageId, thread.suggestion!.key)?.getBoundingClientRect() ?? null
        : () => passageBounds(pageId,thread.id),
  };
}
function scrollTo(node: Element | null | undefined) {
  node?.scrollIntoView({
    block: "nearest",
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth",
  });
}

const idleReview = () => null;
const noReviewListener = () => () => {};

export function Discussions({
  workspaceId,
  pageId,
  currentUserId,
  workspaceSlug = "",
  comments: initialComments,
  canComment: initialPermission,
  locale,
  focusCommentId,
  onChanged,
  alongsideEditor = false,
  recordPage = false,
  saved,
  viewer,
}: Props) {
  const router = useRouter();
  const appleKeys = useIsMac();
  const zh = locale.startsWith("zh");
  const documentState = useDiscussionDocument(pageId);
  const stored = documentState?.snapshot?.comments ?? initialComments;
  const canComment = documentState?.snapshot?.canComment ?? initialPermission;
  const [cell, showCell] = useState<ColumnRequest>();
  const [docked, dock] = useState(false);
  const [floating, show] = useState<Surface | null>(null);
  const [pageDraft, write] = useState<CommentRequest | null>(null);
  const [panelDraft, compose] = useState(false);
  const [stale, staleness] = useState<Set<string>>(emptyIds);
  const [selected, pick] = useState<string>();
  const [filter, filterBy] = useState(allDiscussions);
  const [notifications] = useCommentNotifications(pageId);
  const reviews = documentState?.reviews;
  const review = useSyncExternalStore(
    reviews?.subscribe ?? noReviewListener,
    reviews?.read ?? idleReview,
    idleReview,
  );
  const comments = useMemo(() => {
    if (!review) return stored;
    const summaries = new Map(review.pending.map(edit => [edit.id, describeReview(edit)]));
    return stored.map(thread => {
      if (!thread.suggestion || thread.resolved) return thread;
      const suggestion = summaries.get(thread.suggestion.key);
      return suggestion ? { ...thread, suggestion, body: reviewText(suggestion, zh) } : thread;
    });
  }, [stored, review, zh]);
  const [search, searchBy] = useState("");
  const [searching, showSearch] = useState(false);
  const [order, sort] = useState<string[]>([]);
  const [jumpId, scroll] = useState<string>();
  const [showPageDiscussions] = usePageDiscussionDisplay(pageId);
  const [allPage, expandPage] = useState(false);
  const [hover, over] = useState<string | null>(null);
  const reading = useDiscussionReading(pageId, currentUserId, comments);
  const { unread } = reading;
  const pageSection = useRef<HTMLDivElement>(null);
  const current = useRef({ comments, docked, onChanged, floating });
  useLayoutEffect(() => {
    current.current = { comments, docked, onChanged, floating };
  });
  const refresh = useCallback(
    (layout = false) => {
      current.current.onChanged?.();
      if (layout) router.refresh();
    },
    [router],
  );
  const ownsSnapshot = !!documentState;
  useEffect(() => {
    if (!ownsSnapshot) return subscribeToReplies(pageId, () => refresh(true));
  }, [pageId, refresh, ownsSnapshot]);

  // Opening a wide thread replaces its button, but the keyed slot stays
  // mounted. Return to the new button after React has restored the preview.
  const restoreTo = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const slot = restoreTo.current;
    restoreTo.current = null;
    if (floating || !slot?.isConnected) return;
    slot
      .querySelector<HTMLElement>(".margin-open, button.margin-comment")
      ?.focus({ preventScroll: true });
  }, [floating]);
  const closeFloat = useCallback(
    (restore: boolean) => {
      const opener = current.current.floating?.opener;
      show(null);
      over(null);
      if (!restore) return;
      if (opener?.isConnected) {
        restoreTo.current = opener;
        return;
      }
      const editor = liveEditors.get(pageId)?.editor;
      if (editor && !editor.isDestroyed)
        editor.commands.focus(undefined, { scrollIntoView: false });
    },
    [pageId],
  );
  const closePanel = useCallback(() => {
    dock(false);
    pick(undefined);
    over(null);
    compose(false);
    scroll(undefined);
  }, []);

  useEffect(() => {
    const focus = (event:Event) => {
      if ((event as CustomEvent).detail?.insights) closePanel();
    };
    window.addEventListener(FOCUS_DISCUSSIONS, focus);
    return () => window.removeEventListener(FOCUS_DISCUSSIONS, focus);
  }, [closePanel]);

  const jump = useCallback(
    (thread: CommentNode) => {
      const anchor = thread.spans?.[0];
      pick(thread.id);
      if (thread.suggestion && !thread.resolved) {
        const target = suggestionNode(pageId, thread.suggestion.key);
        if (target) {
          scrollTo(target);
          return;
        }
      }
      if (!thread.blockId) {
        const prop = thread.propertyId
          ? document.querySelector(
              `[data-disc-row="${CSS.escape(pageId)}"][data-disc-property="${CSS.escape(thread.propertyId)}"]`,
            )
          : null;
        scrollTo(prop ?? pageSection.current);
        if (prop && !matchMedia("(prefers-reduced-motion: reduce)").matches)
          prop.animate(
            [
              { backgroundColor: "var(--selection-soft)" },
              { backgroundColor: "transparent" },
            ],
            { duration: 1300 },
          );
        return;
      }
      const detail = {
        pageId,
        commentId: thread.id,
        revealOnly: true,
        ...(anchor ?? {
          blockId: thread.blockId,
          quote: thread.quote,
          from: thread.anchorFrom,
          to: thread.anchorTo,
        }),
      };
      window.dispatchEvent(new CustomEvent(COMMENT_JUMP_EVENT, { detail }));
    },
    [pageId],
  );
  const openPane = useCallback(
    (id?: string) => {
      const { comments, docked } = current.current;
      const covered = !!document.querySelector(
        ".workspace-stage > .workspace-assistant[aria-expanded=true]",
      );
      if (!id && docked && !covered) {
        closePanel();
        return;
      }
      window.dispatchEvent(new Event(FOCUS_DISCUSSIONS));
      if (covered && docked && !id) return;
      const item = parentOf(comments, id);
      if (!docked) sort(newest(comments));
      filterBy(allDiscussions);
      searchBy("");
      showSearch(false);
      show(null);
      dock(true);
      pick(item?.id);
      scroll(id);
      if (id && item) requestAnimationFrame(() => jump(item));
    },
    [closePanel, jump],
  );
  const openThread = useCallback(
    (id: string, wholeBlock = false, overlap?: string[]) => {
      const { comments, docked } = current.current;
      const item = parentOf(comments, id);
      if (!item) return;
      if (docked) {
        openPane(id);
        return;
      }
      const trigger = document.activeElement;
      const slot = trigger?.matches(".margin-open, button.margin-comment")
        ? trigger.closest<HTMLElement>(".margin-slot")
        : null;
      show((prev) =>
        prev?.threadId === item.id && !!prev.wholeBlock === wholeBlock && prev.overlap?.join(" ")===overlap?.join(" ")
          ? null
          : {
              threadId: item.id,
              opener: slot?.dataset.noteId === item.id ? slot : undefined,
              wholeBlock,
              overlap,
              anchor: threadAnchor(pageId, item, wholeBlock),
            },
      );
    },
    [pageId, openPane],
  );
  // An edit can be clicked before its debounced comment write returns.
  // Resolve its server id when available so replies always have a real parent.
  const [requestedReview, requestReview] = useState<string>();
  useEffect(() => {
    if (!review) return;
    const open = (event: MouseEvent) => {
      const element = event.target instanceof Element ? event.target : null;
      const mark = element?.closest<HTMLElement>("[data-suggestion-id]");
      if (mark?.dataset.suggestionId && !review.editor.isDestroyed &&
          review.editor.view.dom.contains(mark) && window.getSelection()?.isCollapsed)
        requestReview(mark.dataset.suggestionId);
      else requestReview(undefined);
    };
    document.addEventListener("click", open, true);
    return () => document.removeEventListener("click", open, true);
  }, [review]);
  useEffect(() => {
    if (!requestedReview) return;
    const thread = comments.find(c => !c.resolved && c.suggestion?.key === requestedReview);
    if (thread) openThread(thread.id);
    if (thread || !review?.pending.some(change => change.id === requestedReview)) requestReview(undefined);
  }, [comments, requestedReview, review, openThread]);
  const request = useCallback(
    (anchor: CommentRequest) => {
      if (!canComment) return;
      if (anchor.agentToken && anchor.blockId) {
        const id = threadForMention(current.current.comments, anchor);
        if (id) {
          if (current.current.docked) openPane(id);
          else show({ threadId: id, anchor });
          return;
        }
      }
      if (anchor.oversized) {
        toast.message(
          zh
            ? `请选择不超过 ${MAX_DISCUSSION_BLOCKS} 段或 ${MAX_DISCUSSION_CHARS} 字的内容。`
            : `Select up to ${MAX_DISCUSSION_BLOCKS} blocks and ${MAX_DISCUSSION_CHARS} characters.`,
        );
        return;
      }
      if (
        alongsideEditor &&
        (anchor.blockId || anchor.bounds || anchor.propertyId)
      ) {
        show({ anchor });
        return;
      }
      show(null);
      if (!showPageDiscussions) {
        if (!current.current.docked) openPane();
        compose(true);
        filterBy(allDiscussions);
        searchBy("");
        requestAnimationFrame(() =>
          document
            .getElementById("discussion-pane-" + pageId)
            ?.querySelector<HTMLTextAreaElement>(".disc-panel-new textarea")
            ?.focus({ preventScroll: true }),
        );
        return;
      }
      write(anchor);
      requestAnimationFrame(() => {
        scrollTo(pageSection.current);
        pageSection.current
          ?.querySelector<HTMLTextAreaElement>(".disc-page-new textarea")
          ?.focus({ preventScroll: true });
      });
    },
    [alongsideEditor, canComment, zh, openPane, showPageDiscussions, pageId],
  );
  useEffect(() => {
    function open(event: Event) {
      const detail = (
        event as CustomEvent<{ pageId: string; threadId?: string }>
      ).detail;
      if (detail?.pageId === pageId) openPane(detail.threadId);
    }
    function property(event: Event) {
      const item = (event as CustomEvent<ColumnRequest>).detail;
      if (item?.owner !== pageId || !item.origin?.isConnected) return;
      show(null);
      showCell(item);
    }
    function draft(event: Event) {
      const detail = (event as CustomEvent<CommentRequest>).detail;
      if (
        detail?.pageId
          ? detail.pageId !== pageId
          : !!document.querySelector(".db-peek") &&
            !pageSection.current?.closest(".db-peek")
      )
        return;
      request(detail ?? { pageId });
    }
    function changes(event: Event) {
      const detail = (event as CustomEvent<CommentAnchorStateRequest>).detail;
      if (detail?.pageId !== pageId) return;
      const ids = detail.staleIds;
      staleness((old) =>
        old.size === ids.length && ids.every((id) => old.has(id))
          ? old
          : new Set(ids),
      );
    }
    window.addEventListener(COLUMN_COMMENT, property);
    window.addEventListener(DISCUSSION_EVENT, open);
    window.addEventListener(COMMENT_EVENT, draft);
    window.addEventListener(COMMENT_ANCHOR_STATE_EVENT, changes);
    return () => {
      window.removeEventListener(COLUMN_COMMENT, property);
      window.removeEventListener(DISCUSSION_EVENT, open);
      window.removeEventListener(COMMENT_EVENT, draft);
      window.removeEventListener(COMMENT_ANCHOR_STATE_EVENT, changes);
    };
  }, [pageId, openPane, request]);
  useEffect(() => {
    if (focusCommentId) openPane(focusCommentId);
  }, [focusCommentId, openPane]);
  useEffect(() => {
    if (!docked || !selected) return;
    const reveal = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== pageId) return;
      const thread = parentOf(current.current.comments, selected);
      if (thread) jump(thread);
    };
    window.addEventListener(COMMENT_JUMP_READY, reveal);
    return () => window.removeEventListener(COMMENT_JUMP_READY, reveal);
  }, [docked, selected, jump, pageId]);
  useEffect(() => {
    if (!docked || !jumpId) return;
    const element = document
      .getElementById("discussion-pane-" + pageId)
      ?.querySelector(`[data-disc-message="${CSS.escape(jumpId)}"]`);
    if (!element) return;
    scrollTo(element);
    scroll(undefined);
  }, [comments, docked, jumpId, pageId]);
  const open = comments.filter((c) => !c.resolved);
  const reason = saved ? comments.find(c => c.id === reasonId(pageId)) : undefined;
  const pageThreads = open.filter((c) => !c.blockId && !c.propertyId && c !== reason);
  const popup = parentOf(comments, floating?.threadId);
  useEffect(() => {
    if (floating?.threadId && (!popup || popup.resolved)) closeFloat(false);
  }, [floating, popup, closeFloat]);
  const active = floating?.threadId ?? (docked ? selected : undefined);
  // Keep every quoted fragment active while the group is open. Individual
  // thread hover only changes the highlight outside a grouped popover.
  const matches = useMemo(() => {
    if (floating?.wholeBlock && popup) {
      return comments.filter(c => !c.resolved && !reactionOnly(c) &&
        c.blockId === popup.blockId && c.propertyId === popup.propertyId)
        .sort((a,b) => Number(!!a.suggestion) - Number(!!b.suggestion) || latest(b).localeCompare(latest(a)));
    }
    const ids = floating?.overlap;
    return ids ? comments.filter(c=>!c.resolved && ids.includes(c.id))
      .sort((a,b) => Number(!!a.suggestion) - Number(!!b.suggestion) || latest(b).localeCompare(latest(a))) : [];
  },[comments,floating,popup]);
  const stack = matches.length > 1;
  const groupIds = useMemo(()=>stack ? matches.map(c=>c.id) : null,[stack,matches]);
  const highlighted = groupIds ?? hover ?? active ?? null;
  useEffect(() => {
    liveEditors.get(pageId)?.highlightComment?.(highlighted);
  }, [pageId, highlighted]);
  useEffect(() => {
    return () => {
      liveEditors.get(pageId)?.highlightComment?.(null);
    };
  }, [pageId]);
  useLayoutEffect(() => {
    if (!floating || floating.threadId) return;
    const highlight = liveEditors.get(pageId)?.highlightDraft;
    if (!highlight) return;
    const { spans, quote, blockId, from, to } = floating.anchor;
    const ranges =
      spans ??
      (quote && blockId && from != null && to != null
        ? [{ quote, blockId, from, to }]
        : []);
    highlight(ranges);
    return () => highlight([]);
  }, [pageId, floating]);

  const resolved = useCallback((id: string, done: boolean) => {
    show((prev) => (prev?.threadId === id ? null : prev));
    if (done) pick((prev) => (prev === id ? undefined : prev));
    over(null);
  }, []);
  const context: DiscussionScope = {
    workspaceId,
    pageId,
    locale,
    zh,
    slug: workspaceSlug,
    canComment,
    review,
    stale,
    refresh,
    ...reading,
    viewer: viewer ??
      comments.find((c) => c.author.id === currentUserId)?.author ?? {
        id: currentUserId,
        name: zh ? "我" : "You",
        avatarUrl: null,
      },
    jump,
    leaveForLog: () => {
      closeFloat(false);
      showCell(undefined);
      closePanel();
    },
    highlight: over,
    resolved,
    receive: documentState?.receive,
  };
  const ordered = useMemo(() => {
    if (!docked) return [];
    const rank = new Map(order.map((id, i) => [id, i]));
    const q = search.trim().toLocaleLowerCase();
    return comments
      .filter(
        (c) =>
          matchesDiscussion(filter, c, currentUserId, unread) &&
          (!q ||
            [
              c.quote,
              c.originalQuote,
              ...[c, ...c.replies].flatMap((r) => [
                r.agent?.name,
                r.body,
                r.author.name,
              ]),
            ].some((value) => value?.toLocaleLowerCase().includes(q))),
      )
      .sort((a, b) => (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1));
  }, [comments, order, filter, search, docked, currentUserId, unread]);
  const suggestions = useMemo(() => {
    if (!review || !docked) return [];
    const query = search.trim().toLocaleLowerCase();
    const recorded = new Set(comments.filter(c => !c.resolved).map(c => c.suggestion?.key));
    return review.pending.filter(item =>
      !recorded.has(item.id) &&
      matchesReview(filter, !item.authorId || item.authorId === currentUserId) &&
      (!query || [item.kind !== "insert" && item.before?.text, item.after?.text].some(
        value => value && value.toLocaleLowerCase().includes(query))),
    ) ?? [];
  }, [comments, review, filter, currentUserId, search, docked]);
  const card = popup ? (
    <div className="disc-card" data-stack={stack || undefined}>
      {(stack ? matches : [popup]).map((thread) => (
        <Thread key={thread.id} placement="card" thread={thread} />
      ))}
    </div>
  ) : null;
  const canDockInMargin = !!(
    popup?.blockId &&
    !(stack && floating?.overlap) &&
    !reactionOnly(popup) &&
    !popup.propertyId &&
    alongsideEditor &&
    !docked &&
    !popup.resolved
  );
  const float =
    floating && (!floating.threadId || popup) ? (
      <CommentFloat
        key={popup?.id ?? "draft"}
        pageId={pageId}
        locale={locale}
        anchor={floating.anchor}
        expanded={!!popup}
        dismiss={closeFloat}
      >
        {popup ? (
          card
        ) : floating.anchor.reaction ? (
          <SelectionReaction anchor={floating.anchor} comments={comments} onSent={() => {
            if (current.current.floating !== floating) return;
            const editor = liveEditors.get(pageId)?.editor;
            if (editor && !editor.isDestroyed && floating.anchor.bounds?.())
              editor.commands.setTextSelection(editor.state.selection.to);
            closeFloat(true);
          }} />
        ) : (
          <Composer
            key={[
              floating.anchor.blockId,
              floating.anchor.from,
              floating.anchor.to,
              floating.anchor.propertyId,
              floating.anchor.agentToken,
              floating.anchor.agentMentionKey,
            ].join(":")}
            anchor={floating.anchor}
            onSent={(id, assigned) => {
              // A delayed reply must never reopen a dismissed discussion or
              // steal a newer selection and its unsent text.
              if (current.current.floating !== floating) return;
              const editor = liveEditors.get(pageId)?.editor;
              if (
                editor &&
                !editor.isDestroyed &&
                !editor.state.selection.empty
              )
                editor.commands.setTextSelection(editor.state.selection.to);
              if (docked) {
                show(null);
                filterBy(allDiscussions);
                pick(id);
                scroll(id);
                searchBy("");
              } else if (floating.anchor.blockId && !assigned) {
                // Sending a note leaves a quiet marker on the document.
                // A delegated task stays open so its progress remains visible.
                closeFloat(true);
              } else {
                // The original selection can be replaced by an edit in this
                // very thread. Reacquire its live decoration on each layout.
                show({
                  threadId: id,
                  anchor: {
                    ...floating.anchor,
                    bounds: () => passageBounds(pageId,id),
                  },
                });
              }
            }}
            dismiss={() => closeFloat(true)}
          />
        )}
      </CommentFloat>
    ) : null;
  return (
    <Scope.Provider value={context}>
      {cell && (
        <CellThread
          key={cell.pageId + cell.propertyId}
          request={cell}
          close={() => showCell(undefined)}
        />
      )}
      <DiscussionButton
        pageId={pageId}
        locale={locale}
        open={docked}
        count={comments.length}
        unread={notifications !== "none" && !!unread.size}
        preview={<RecentDiscussions comments={comments} openPane={openPane} />}
      />
      {alongsideEditor && (
        <DiscussionMargin
          pageId={pageId}
          locale={locale}
          comments={comments}
          canComment={canComment}
          onThread={openThread}
          activeId={hover ?? active ?? undefined}
          expanded={
            canDockInMargin && popup
              ? {
                  id: popup.id,
                  content: (
                    <div className="disc-card">
                      <Thread key={popup.id} placement="card" thread={popup} inMargin />
                    </div>
                  ),
                  fallback: float,
                  dismiss: closeFloat,
                }
              : undefined
          }
          renderPreview={(thread, open, label) => (
            <Thread thread={thread} placement="margin" openPreview={open} previewLabel={label} />
          )}
          onHighlight={over}
          unread={notifications === "none" ? emptyIds : unread}
          docked={docked}
        />
      )}
      <div
        ref={pageSection}
        data-disc-page={pageId}
        hidden={!showPageDiscussions}
        className="disc-page"
        data-has-comments={
          !!reason || !!pageThreads.length ||
          !!pageDraft ||
          (recordPage && canComment) ||
          undefined
        }
        data-record={recordPage || undefined}
      >
        {showPageDiscussions && (
          <>
            {recordPage && (
              <div className={saved ? "flex items-center justify-between mb-1" : undefined}>
                <h3 className="disc-page-label">{zh ? "评论" : "Comments"}</h3>
                {saved?.editable && canComment && (
                  <ReasonAction workspaceId={workspaceId} pageId={pageId} locale={locale}
                    title={saved.title} legacy={saved.initial} body={reason?.body}/>
                )}
              </div>
            )}
            {reason && !reason.resolved && (
              <Thread key={reason.id} placement="page" thread={reason}
                reveal={!!search.trim() || !!jumpId && reason.replies.some(child => child.id === jumpId)}
                active={selected === reason.id} />
            )}
            {pageThreads.length > 2 && !allPage && (
              <button
                type="button"
                className="disc-earlier focus-ring"
                onClick={() => expandPage(true)}
              >
                <MessageSquare />
                {zh
                  ? "查看之前的 " + (pageThreads.length - 1) + " 条讨论"
                  : "Show " + (pageThreads.length - 1) + " earlier discussions"}
              </button>
            )}
            {(pageThreads.length > 2 && !allPage
              ? pageThreads.slice(-1)
              : pageThreads
            ).map((thread) => (
              <Thread
                key={thread.id}
                placement="page"
                thread={thread}
                reveal={!!search.trim() || !!jumpId && thread.replies.some(child => child.id === jumpId)}
              active={selected === thread.id}
              />
            ))}
            {pageDraft ? (
              <div className="disc-page-new">
                <Composer
                  anchor={pageDraft}
                  dismiss={() => write(null)}
                  onSent={() => write(null)}
                />
              </div>
            ) : (
              (!!pageThreads.length || recordPage) &&
              canComment && (
                <button
                  type="button"
                  className="disc-start focus-ring"
                  aria-label={zh ? "添加评论" : "Add a comment"}
                  onClick={() => request({ pageId })}
                >
                  <Avatar user={context.viewer} size={20} alt="" />
                  <span>{zh ? "添加评论…" : "Add a comment…"}</span>
                </button>
              )
            )}
          </>
        )}
      </div>
      {!canDockInMargin && float}
      {docked && (
        <DiscussionPane
          pageId={pageId}
          locale={locale}
          close={closePanel}
          tools={
            <DiscussionTools
              value={filter}
              onChange={filterBy}
              compose={() => compose(!panelDraft)}
              search={() => {
                showSearch(!searching);
                searchBy("");
              }}
            />
          }
        >
          {searching && (
            <div className="disc-search-row">
              <input
                className="disc-search focus-ring"
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
                  event.stopPropagation();
                  event.preventDefault();
                  if (search) searchBy("");
                  else showSearch(false);
                }}
                autoFocus
                type="search"
                placeholder={
                  zh
                    ? "搜索评论或引用的文字"
                    : "Search comments and quoted text"
                }
                value={search}
                onChange={(event) => searchBy(event.target.value)}
              />
              <button
                type="button"
                className="shell-icon focus-ring"
                aria-label={zh ? "关闭搜索" : "Close search"}
                onClick={() => {
                  showSearch(false);
                  searchBy("");
                }}
              >
                <X />
              </button>
            </div>
          )}
          {panelDraft && (
            <div className="disc-panel-new">
              <Composer
                dismiss={() => compose(false)}
                onSent={() => {
                  compose(false);
                  filterBy(allDiscussions);
                  searchBy("");
                }}
              />
            </div>
          )}
          {review && suggestions.map(item => (
            <SuggestedEdit key={item.id} review={review} item={item} />
          ))}
          {!ordered.length && !suggestions.length && !panelDraft && (
            <div className="disc-empty">
              <MessageSquare />
              <strong>
                {search || filter.mine || filter.agent || !filter.comments
                  ? zh
                    ? "没有符合条件的讨论"
                    : "No matching discussions"
                  : filter.resolved && !filter.unread && !filter.read
                    ? zh
                      ? "暂无已解决的讨论"
                      : "No resolved discussions"
                    : zh
                      ? "暂无讨论"
                      : "No open discussions"}
              </strong>
              {canComment && !search && filter.comments && !filter.agent && (filter.unread || filter.read) && (
                <span>
                  {zh
                    ? shortcutText("选中文字后按 ⌘ ⇧ M 添加评论。",appleKeys)
                    : shortcutText("Select text and press ⌘ ⇧ M to comment.",appleKeys)}
                </span>
              )}
            </div>
          )}
          {ordered.map((thread) => (
            <Thread
              key={thread.id}
              thread={thread}
              placement="panel"
              reveal={!!search.trim() || !!jumpId && thread.replies.some(child => child.id === jumpId)}
              active={selected === thread.id}
            />
          ))}
        </DiscussionPane>
      )}
    </Scope.Provider>
  );
}
