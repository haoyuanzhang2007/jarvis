"use client";
import { clippedPost, revealPostAt } from "@/components/x-post/folding";
import { createPortal } from "react-dom";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { MessageSquareText, MessageSquarePlus } from "lucide-react";
import {
  blockThreads,
  fitThreadCards,
  openDiscussions,
  reactionOnly,
  type InlineMode,
} from "@/lib/discussions";
import { desktopLabel } from "@/lib/desktop-locale";
import { COMMENT_EVENT, type CommentRequest } from "@/lib/editor-events";
import { liveEditors } from "@/lib/live-pages";
import { CommentExcerpt } from "./comment-text";
import { DiscussionTime } from "./time";
import type { CommentNode } from "../comment-panel";
import { Avatar } from "../ui/avatar";
import { blockComment } from "../editor/block-comment";
import { useDismissComment, useReplyScroll } from "./use-dismiss-comment";

type Expanded = {
  id: string;
  content: ReactNode;
  fallback: ReactNode;
  dismiss: (restore: boolean) => void;
};
export type MarginProps = {
  pageId: string;
  locale: string;
  comments: CommentNode[];
  canComment: boolean;
  onThread?: (id: string, wholeBlock: boolean, overlap?: string[]) => void;
  onHighlight?: (id: string | null) => void;
  activeId?: string;
  expanded?: Expanded;
  unread?: Set<string>;
  docked?: boolean;
  renderPreview?: (
    thread: CommentNode,
    open: () => void,
    label: string,
  ) => ReactNode;
};
type Note = { id: string; block: string; records: CommentNode[]; size: number };
type Layout = ReturnType<typeof fitThreadCards>;

function ExpandedNote({
  expanded,
  locale,
}: {
  expanded: Expanded;
  locale: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useDismissComment(panel, expanded.dismiss);
  useReplyScroll(panel, true);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const field = el.querySelector<HTMLTextAreaElement>(".disc-reply textarea");
    (field ?? el).focus({ preventScroll: true });
  }, [expanded.id]);
  return (
    <div
      className="disc-open surface-raised scrollbar-thin"
      role="dialog"
      aria-label={desktopLabel(locale, "Discussions")}
      tabIndex={-1}
      ref={panel}
    >
      {expanded.content}
    </div>
  );
}

function NotePreview({
  record,
  locale,
}: {
  record: CommentNode;
  locale: string;
}) {
  const zh = locale.startsWith("zh");
  const count = record.replies.length;
  const recent = record.replies.at(-1);
  const reply = recent?.agent;
  const active = [record, ...record.replies].find(
    (r) =>
      r.agent?.kind === "request" &&
      (r.agent.status === "running" || r.agent.status === "queued"),
  );

  return (
    <>
      <Avatar user={record.author} size={24} alt="" />
      <span className="margin-text">
        <span className="margin-byline">
          <b>{record.author.name}</b>
          <DiscussionTime at={record.createdAt} locale={locale} compact />
        </span>
        <span className="margin-excerpt" dir="auto">
          <CommentExcerpt body={record.body} target={record.agent?.name} />
        </span>
        {active?.agent ? (
          <span className="margin-responses" aria-live="polite">
            {active.agent.name}
            {zh ? " 正在处理…" : " is working…"}
          </span>
        ) : (
          !!recent && (
            <span className="margin-responses">
              {reply?.kind === "reply" && <span>{reply.name}</span>}
              {zh
                ? count + " 条回复"
                : count + (count === 1 ? " reply" : " replies")}
            </span>
          )
        )}
      </span>
    </>
  );
}

function pageCanvas(pageId: string) {
  return document.querySelector<HTMLElement>(
    `[data-editor-page="${CSS.escape(pageId)}"]`,
  );
}

export function MarginNotes({
  pageId,
  locale,
  mode,
  comments,
  canComment,
  onThread,
  onHighlight,
  activeId,
  expanded,
  unread,
  docked,
  renderPreview,
}: MarginProps & { mode: InlineMode }) {
  const [canvas, setCanvas] = useState<HTMLElement | null>(null);
  const [cards, setCards] = useState(false);
  const rail = useRef<HTMLDivElement>(null);
  const [layout, arrange] = useState<Layout>([]);
  const [hover, setHover] = useState<{ id: string; top: number } | null>(null);
  // Emoji-only quotes get an independent chip in a wide margin. They
  // never increase the counter for a written discussion on the same line.
  const supportsChips = !!renderPreview;
  const previews =
    mode === "default" &&
    !docked &&
    comments.some(
      (c) => c.blockId && !c.resolved && (supportsChips || !reactionOnly(c)),
    );
  const wide = previews && cards;
  const groups = useMemo(
    () => blockThreads(comments, wide && supportsChips),
    [comments, wide, supportsChips],
  );
  const active = expanded?.id;
  const previous = useRef(active);
  useLayoutEffect(() => {
    const element = rail.current;
    const before = previous.current;
    previous.current = active;
    if (!element || !wide || before === active) return;
    // Only a change in the expanded thread stages surrounding notes.
    // Rewrapping text and typing into a comment must follow the anchor.
    element.dataset.reflow = active ? "opening" : "closing";
    const timer = window.setTimeout(() => delete element.dataset.reflow, 550);
    return () => {
      window.clearTimeout(timer);
      delete element.dataset.reflow;
    };
  }, [wide, active]);
  const notes = useMemo(() => {
    const out = new Map<string, Note>();
    for (const [block, group] of groups) {
      if (wide) {
        for (const root of group.records)
          out.set(root.id, {
            id: root.id,
            block,
            records: [root],
            size: root.replies.length + 1,
          });
      } else {
        const id = group.records[0].id;
        out.set(id, { id, block, ...group });
      }
    }
    return out;
  }, [groups, wide]);
  const open = useCallback(
    (id: string, wholeBlock = false, overlap?: string[]) =>
      onThread
        ? onThread(id, wholeBlock, overlap)
        : openDiscussions(pageId, id),
    [pageId, onThread],
  );
  useLayoutEffect(() => {
    const attach = () => setCanvas(pageCanvas(pageId));
    attach();
    const owner = document
      .getElementById("discussion-button-" + pageId)
      ?.closest(".document-root,.db-peek");
    if (!owner || pageCanvas(pageId)) return;
    const watcher = new MutationObserver(() => {
      if (pageCanvas(pageId)) {
        attach();
        watcher.disconnect();
      }
    });
    watcher.observe(owner, { childList: true, subtree: true });
    return () => watcher.disconnect();
  }, [pageId]);

  // Measure only actual editor anchors and actual card boxes. Reposition on
  // text edits, wrapping, image loads, changes to the panel or an AI reply.
  // The notes share the document's scroll container with their paragraphs.
  useLayoutEffect(() => {
    const margin = rail.current;
    const page = canvas?.closest<HTMLElement>(".db-peek,main");
    if (!canvas || !margin || !page) return;
    if (!notes.size) {
      if (layout.length) arrange([]);
      // Reaction-only threads are excluded in compact mode. Keep measuring
      // their rail on first paint and after a narrow window expands, even
      // while there are no written notes or editor anchors to observe.
      if (!previews) return;
      const measure = () => setCards(margin.clientWidth >= 176);
      const resize = new ResizeObserver(measure);
      resize.observe(margin);
      measure();
      return () => resize.disconnect();
    }
    const editorRoot = () => canvas.querySelector(".ProseMirror");
    let root = editorRoot();
    let frame = 0;
    const sync = () => {
      const wideEnough = margin.clientWidth >= 176;
      if (cards !== wideEnough) {
        setCards(wideEnough);
        return;
      }
      // React may temporarily detach the editor (lazy loading, restoring a
      // page). Missing DOM during this interval is not a removed anchor.
      if (!root || !root.isConnected) return;
      const rect = canvas.getBoundingClientRect();
      const viewport = page.getBoundingClientRect();
      const fab =
        wide && active
          ? page.parentElement
              ?.querySelector<HTMLElement>("button.workspace-assistant")
              ?.getBoundingClientRect()
          : undefined;
      const touchesCorner =
        fab &&
        fab.width > 0 &&
        margin.getBoundingClientRect().right + 16 > fab.left - 8;
      const bottom = touchesCorner
        ? Math.min(fab.top, viewport.bottom)
        : viewport.bottom;
      const header =
        page.querySelector(".document-bar")?.getBoundingClientRect().height ||
        42;
      const minimum = Math.min(
        0,
        Math.ceil(viewport.top + header + 12 - rect.top),
      );
      const limit = Math.max(
        165,
        Math.floor(bottom - viewport.top - header - 26),
      );
      const heights = new Map<string, number>();
      for (const el of margin.querySelectorAll<HTMLElement>("[data-note-id]")) {
        heights.set(el.dataset.noteId!, el.offsetHeight);
      }
      const targets = new Map<string, HTMLElement>();
      const marked = new Map<string, HTMLElement>();
      if (root)
        for (const el of root.querySelectorAll<HTMLElement>(
          "[data-block-id],[data-comment-id]",
        )) {
          const { blockId, commentId } = el.dataset;
          if (blockId && groups.has(blockId) && !targets.has(blockId))
            targets.set(blockId, el);
          if (commentId) {
            for (const id of el.dataset.commentIds?.split(" ") ?? [commentId])
              if (notes.has(id) && !marked.has(id)) marked.set(id, el);
          }
        }
      const rows = [];
      for (const { id, block, records } of notes.values()) {
        const target = marked.get(id) ?? targets.get(block);
        // A collapsed post can contain comments far beyond its preview.
        // Dock them at the fold control until the relevant passage opens.
        const folded = target && clippedPost(target);
        const first = (folded?.nextElementSibling ?? target)?.getClientRects()[0];
        if (!first) continue;
        const height = heights.get(id) ?? (wide ? 74 : 24);
        // Match the avatar to the first line of the highlighted passage.
        // A compact counter is centred on that line instead.
        // The anchor is a property of the text, not the card state. A
        // focus-dependent offset sorts neighbours on the same line again.
        const offset = wide ? 28 : height / 2;
        const top =
          first.top + Math.min(first.height, 28) / 2 - rect.top - offset;
        rows.push({ id, top, height, order: records[0].anchorFrom ?? 0 });
      }
      const next = fitThreadCards(
        rows,
        active,
        wide ? 10 : 2,
        minimum,
        wide && active
          ? { bottom: bottom - rect.top - 12, height: limit }
          : undefined,
      );
      const maxHeight =
        (next.find((row) => row.id === active)?.limit ?? limit) + "px";
      if (margin.style.getPropertyValue("--note-limit") !== maxHeight)
        margin.style.setProperty("--note-limit", maxHeight);
      arrange((old) =>
        old.length === next.length &&
        next.every(
          (r, i) =>
            old[i].id === r.id &&
            old[i].top === r.top &&
            old[i].height === r.height,
        )
          ? old
          : next,
      );
    };
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          sync();
        });
    };
    const resize = new ResizeObserver(schedule);
    const observer = new MutationObserver((records) => {
      if (!root || !root.isConnected) {
        root = editorRoot();
        if (!root) return;
        schedule();
      } else if (records.some((record) => root?.contains(record.target))) {
        schedule();
      }
    });
    // Watch the host, since a suspended EditorContent can replace its
    // ProseMirror root. Ignore mutations from the margin portal itself.
    if (notes.size)
      observer.observe(canvas, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          "open",
          "hidden",
          "data-collapsed",
          "data-x-fold",
          "data-block-id",
          "data-comment-id",
          "data-comment-ids",
        ],
      });
    resize.observe(margin);
    resize.observe(page);
    resize.observe(canvas);
    if (notes.size) {
      for (const el of margin.querySelectorAll<HTMLElement>("[data-note-id]"))
        resize.observe(el);
      for (const el of root?.querySelectorAll("img,video,iframe") ?? [])
        resize.observe(el);
    }
    sync();
    return () => {
      observer.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [canvas, cards, previews, notes, wide, groups, active, layout.length]);

  useEffect(() => {
    if (!canvas) return;
    const page = canvas.closest(".db-peek,main");
    let settled: ReturnType<typeof setTimeout> | undefined;
    let target: Element | null = null;
    const place = () => {
      const origin = target?.closest<HTMLElement>(".ProseMirror [data-block-id]");
      const id = origin?.dataset.blockId;
      const next =
        origin && id && !groups.has(id)
          ? {
              id,
              top:
                origin.getBoundingClientRect().top -
                canvas.getBoundingClientRect().top,
            }
          : null;
      setHover((old) =>
        old?.id === next?.id && old?.top === next?.top ? old : next,
      );
    };
    const move = (event: PointerEvent) => {
      if (!canComment || !(event.target instanceof Element) || event.target.closest(".discussion-margin")) return;
      target = event.target;
      if (settled === undefined) place();
    };
    const leave = () => {
      target = null;
      setHover(null);
    };
    // A stationary mouse generates pointerover for every passing paragraph
    // in Chromium. Avoid measuring and moving a button on every wheel tick.
    const onScroll = () => {
      if (settled === undefined && target) setHover(null);
      clearTimeout(settled);
      settled = setTimeout(() => {
        settled = undefined;
        if (target?.isConnected && target.matches(":hover")) place();
      }, 100);
    };
    const click = (event: MouseEvent) => {
      if (
        !(event.target instanceof Element) ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !window.getSelection()?.isCollapsed
      )
        return;
      const mark = event.target.closest<HTMLElement>(
        ".ProseMirror [data-comment-id]",
      );
      const id = mark?.dataset.commentId;
      if (id && id !== "draft")
        open(
          id,
          false,
          mark?.dataset.commentIds?.split(" ").filter((key) => key !== "draft"),
        );
    };
    canvas.addEventListener("click", click);
    if (canComment) page?.addEventListener("scroll", onScroll, { passive: true });
    canvas.addEventListener("pointerover", move);
    canvas.addEventListener("pointerleave", leave);
    return () => {
      canvas.removeEventListener("click", click);
      clearTimeout(settled);
      page?.removeEventListener("scroll", onScroll);
      canvas.removeEventListener("pointerover", move);
      canvas.removeEventListener("pointerleave", leave);
    };
  }, [canvas, canComment, groups, open]);
  const add = (id: string) => {
    const editor = liveEditors.get(pageId)?.editor;
    const anchor =
      editor && !editor.isDestroyed
        ? blockComment(editor.state.doc, id, pageId)
        : null;
    const detail: CommentRequest = { pageId, blockId: id, ...anchor };
    window.dispatchEvent(new CustomEvent(COMMENT_EVENT, { detail }));
    setHover(null);
  };
  if (!canvas) return expanded?.fallback ?? null;
  const inline =
    wide &&
    !!expanded &&
    layout.some((row) => row.id === expanded.id) &&
    notes.has(expanded.id);
  return (
    <>
      {createPortal(
        <div
          className="discussion-margin"
          ref={rail}
          data-cards={previews || undefined}
          data-expanded={!!active || undefined}
        >
          {canComment &&
            hover &&
            !active &&
            !layout.some(
              (r) => r.top < hover.top + 27 && r.top + r.height > hover.top,
            ) && (
              <button
                type="button"
                data-comment-trigger
                className="inline-add focus-ring"
                style={{ top: hover.top }}
                aria-label={desktopLabel(locale, "Comment on block")}
                title={desktopLabel(locale, "Comment on block")}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => add(hover.id)}
              >
                <MessageSquarePlus />
              </button>
            )}
          {layout.map((row) => {
            const group = notes.get(row.id);
            if (!group) return null;
            const { records, size } = group;
            const item = records[0];
            const fresh = records.some(
              (r) =>
                unread?.has(r.id) ||
                r.replies.some((child) => unread?.has(child.id)),
            );
            const selected = records.some((r) => r.id === activeId);
            const shown = inline && expanded?.id === item.id;
            const label =
              desktopLabel(locale, "Open discussion") +
              " · " +
              item.author.name +
              " · " +
              size;
            const show = () => {
              const id = CSS.escape(item.id);
              const mark = canvas.querySelector(
                '[data-comment-id="' + id + '"],[data-comment-ids~="' + id + '"]',
              ) ?? canvas.querySelector('[data-block-id="' + CSS.escape(group.block) + '"]');
              if (mark && revealPostAt(mark)) mark.scrollIntoView({ block: "center", inline: "nearest" });
              open(item.id, !wide);
            };
            return (
              <div
                className="margin-slot"
                data-note-id={item.id}
                data-compact={!wide}
                data-current={shown || undefined}
                key={item.id}
                style={{ translate: "0 " + row.top + "px" }}
                onPointerEnter={wide ? () => onHighlight?.(item.id) : undefined}
                onPointerLeave={wide ? () => onHighlight?.(null) : undefined}
              >
                {shown && expanded ? (
                  <ExpandedNote expanded={expanded} locale={locale} />
                ) : wide && renderPreview ? (
                  reactionOnly(item) ? (
                    <div className="margin-chips">
                      {renderPreview(item, show, label)}
                    </div>
                  ) : (
                    <div
                      className="margin-comment margin-preview disc-card"
                      data-comment-trigger
                      data-compact="false"
                      data-active={selected || undefined}
                      data-unread={fresh || undefined}
                    >
                      {renderPreview(item, show, label)}
                    </div>
                  )
                ) : (
                  <button
                    type="button"
                    className="margin-comment focus-ring"
                    data-compact={!wide}
                    aria-label={label}
                    data-comment-trigger
                    data-unread={fresh || undefined}
                    data-active={selected || undefined}
                    onClick={show}
                  >
                    {wide ? (
                      <NotePreview record={item} locale={locale} />
                    ) : (
                      <>
                        <MessageSquareText />
                        <span>{size}</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>,
        canvas,
      )}
      {!inline && expanded?.fallback}
    </>
  );
}
