"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Plus, X, Loader2 } from "lucide-react";
import {
  getPropertyCommentsAction,
  getRowCommentsAction,
} from "@/server/actions/pages";
import { safeAction } from "@/lib/actions-client";
import type { ColumnRequest } from "../database/cell-comment";
import { CommentFloat } from "../inline-comments";
import { Composer } from "./composer";
import { useDiscussionReading } from "./reading";
import { Thread } from "./thread";
import {
  Scope,
  subscribeToReplies,
  useDiscussion,
  type DiscussionScope,
} from "./client";

type Loaded = Awaited<ReturnType<typeof getPropertyCommentsAction>>;

export function CellThread({
  request,
  close,
}: {
  request: ColumnRequest;
  close: () => void;
}) {
  const { pageId, origin, propertyId, owner } = request;
  useEffect(() => {
    origin.dataset.discActive = "true";
    return () => {
      delete origin.dataset.discActive;
    };
  }, [origin]);
  const scope = useDiscussion();
  const { zh, locale, refresh: reload } = scope;
  const [snapshot, setSnapshot] = useState<Loaded>();
  const [compose, newThread] = useState(false);
  const [history, showResolved] = useState(false);
  const sequence = useRef(0);
  const card = useRef<HTMLDivElement>(null);
  const submitted = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const panel = card.current;
    const id = submitted.current;
    if (!id || !panel) return;
    const thread = panel.querySelector<HTMLElement>(
      '[data-thread-id="' + CSS.escape(id) + '"]',
    );
    if (!thread) return;
    submitted.current = undefined;
    const current = document.activeElement;
    if (current && current !== document.body && !panel.contains(current))
      return;
    const next =
      thread.querySelector<HTMLElement>(".disc-reply textarea") ?? panel;
    next.focus({ preventScroll: true });
    if (
      panel.parentElement &&
      panel.parentElement.scrollHeight > panel.parentElement.clientHeight
    )
      thread.scrollIntoView({ block: "nearest" });
  }, [snapshot]);
  const load = useCallback(async () => {
    const token = ++sequence.current;
    const result = await safeAction(
      () =>
        propertyId
          ? getPropertyCommentsAction(pageId, propertyId)
          : getRowCommentsAction(pageId, owner),
      { locale },
    );
    if (token === sequence.current)
      setSnapshot(result.ok ? result.value : { error: result.error });
  }, [pageId, propertyId, locale, owner]);
  // A post already returned an authenticated snapshot. Keep the row
  // and property threads separate and do not invalidate the whole table.
  const applied = useRef(false);
  const receive: NonNullable<DiscussionScope["receive"]> = (next) => {
    if (next.pageId !== pageId || next.currentUserId !== scope.viewer.id)
      return;
    sequence.current++;
    applied.current = true;
    setSnapshot((before) =>
      before && !("error" in before)
        ? {
            ...before,
            canComment: next.canComment,
            comments: next.comments.filter(
              (c) =>
                !c.blockId && (c.propertyId ?? null) === (propertyId ?? null),
            ),
          }
        : before,
    );
    if (pageId === scope.pageId) scope.receive?.(next);
  };
  const refresh = useCallback(
    (layout = false) => {
      if (!applied.current || layout) void load();
      applied.current = false;
      if (layout) reload(true);
    },
    [load, reload],
  );
  useEffect(() => {
    void load();
    if (pageId !== scope.pageId)
      return subscribeToReplies(pageId, () => void load());
  }, [load, scope.pageId, pageId]);
  // Refresh the column's thread after a same-row turn even when the
  // surrounding page did not remount its property grid.
  useEffect(() => {
    if (pageId === scope.pageId)
      return subscribeToReplies(pageId, () => void load());
  }, [pageId, scope.pageId, load]);
  const ready = snapshot && !("error" in snapshot) ? snapshot : undefined;
  const reading = useDiscussionReading(pageId, scope.viewer.id, ready?.comments ?? []);
  const name = ready?.name;
  const anchor = useMemo(
    () => ({
      pageId,
      propertyId,
      quote: propertyId ? name?.slice(0, 500) : undefined,
      origin,
      bounds: () => origin.getBoundingClientRect(),
    }),
    [pageId, propertyId, name, origin],
  );
  const threads = ready?.comments.filter((c) => history || !c.resolved) ?? [];
  const resolved = ready?.comments.filter((item) => item.resolved).length ?? 0;
  const add = zh ? "新建讨论" : "Start a discussion";
  return (
    <CommentFloat
      pageId={pageId}
      locale={locale}
      anchor={anchor}
      expanded
      dismiss={(restore) => {
        close();
        if (restore)
          (origin.matches("button")
            ? origin
            : origin.querySelector<HTMLButtonElement>(
                propertyId
                  ? ".db-cell-disc"
                  : ".db-disc-count, .db-row-menu-trigger, .db-row-actions button",
              )
          )?.focus({ preventScroll: true });
      }}
    >
      <div className="disc-card disc-property" ref={card} tabIndex={-1}>
        <div className="disc-card-nav">
          <span title={name}>
            {name ||
              (propertyId
                ? zh
                  ? "属性"
                  : "Property"
                : zh
                  ? "评论"
                  : "Comments")}
          </span>
          {ready?.canComment && threads.length > 0 && (
            <button
              type="button"
              className="shell-icon focus-ring"
              aria-label={add}
              onClick={() => newThread(true)}
            >
              <Plus />
            </button>
          )}
          <button
            type="button"
            className="shell-icon focus-ring"
            aria-label={zh ? "关闭" : "Close"}
            onClick={close}
          >
            <X />
          </button>
        </div>
        {!snapshot ? (
          <div className="disc-loading" aria-busy>
            <Loader2 className="animate-spin" />
          </div>
        ) : "error" in snapshot ? (
          <p role="alert">{snapshot.error}</p>
        ) : (
          <Scope.Provider
            value={{
              ...scope,
              ...reading,
              receive,
              pageId,
              refresh,
              canComment: snapshot.canComment,
            }}
          >
            {threads.map((thread) => (
              <Thread key={thread.id} thread={thread} placement="card" />
            ))}
            {!threads.length && !snapshot.canComment && (
              <p>{zh ? "暂无讨论" : "No open discussions"}</p>
            )}
            {(!threads.length || compose) && snapshot.canComment && (
              <Composer
                anchor={anchor}
                onSent={(id) => {
                  submitted.current = id;
                  newThread(false);
                }}
                dismiss={() => (compose ? newThread(false) : close())}
              />
            )}
            {!!resolved && (
              <button
                className="disc-earlier focus-ring"
                type="button"
                onClick={() => showResolved(!history)}
              >
                {history
                  ? zh
                    ? "隐藏已解决的讨论"
                    : "Hide resolved discussions"
                  : zh
                    ? "查看 " + resolved + " 条已解决的讨论"
                    : "Show resolved (" + resolved + ")"}
              </button>
            )}
          </Scope.Provider>
        )}
      </div>
    </CommentFloat>
  );
}
