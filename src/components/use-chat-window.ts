"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { readChatWindowAction } from "@/server/actions/chat-history";
import type { PanelMessage, PanelThread } from "./chat-panel";

/** Keep full pages already read. The newest window can overlap
 * them (e.g. after sending a question), and always wins on duplicates. */
export function mergeWindows(earlier: PanelMessage[], tail: PanelMessage[]) {
  const overlap = new Set(tail.map((item) => item.id));
  const boundary = earlier.findIndex((item) => overlap.has(item.id));
  return [...(boundary < 0 ? earlier : earlier.slice(0, boundary)), ...tail];
}

/** Dropdown content unmounts as soon as an action is selected. Keep the
 * resulting link on the answer, including in earlier pages of the transcript. */
export function withSavedNote(message: PanelMessage, pageId: string, title: string): PanelMessage {
  const meta = message.meta && typeof message.meta === "object" && !Array.isArray(message.meta)
    ? message.meta : {};
  return { ...message, meta: { ...meta, savedPageId: pageId, savedPageTitle: title } };
}

export function useChatWindow(
  workspaceId: string,
  id: string | null,
  recent: PanelThread | null,
  locale: string,
  listRef: RefObject<HTMLDivElement | null>,
  streaming: boolean,
) {
  const [extra, setExtra] = useState<{
    id: string;
    messages: PanelMessage[];
    done: boolean;
  }>();
  const [remote, setRemote] = useState<PanelThread>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [attempt, retry] = useState(0);
  const epoch = useRef(0);
  const prepending = useRef(false);
  const bookmark = useRef<{
    id: string;
    first: HTMLElement;
    top: number;
    count: number;
  } | null>(null);
  const initial = useMemo(() => {
    if (recent && !recent.summaryOnly) return recent;
    if (!remote || remote.id !== id) return null;
    // Pinning and unread state are independent of message timestamps.
    if (!recent) return remote;
    return {
      ...remote,
      title: recent.title,
      pinnedAt: recent.pinnedAt,
      unread: recent.unread,
      archivedAt: recent.archivedAt,
      agentId: recent.agentId,
    };
  }, [recent, remote, id]);
  const stamp = recent?.updatedAt ? new Date(recent.updatedAt).getTime() : 0;
  const synced = remote && remote.id === id && remote.updatedAt ? new Date(remote.updatedAt).getTime() : 0;
  const active = useMemo(
    () =>
      initial && extra?.id === id
        ? {
            ...initial,
            messages: mergeWindows(extra.messages, initial.messages),
          }
        : initial,
    [extra, id, initial],
  );
  useEffect(() => {
    epoch.current++;
    setExtra(undefined);
    setRemote(undefined);
    setFailure(undefined);
    setLoadingMore(false);
    prepending.current = false;
    bookmark.current = null;
  }, [workspaceId, id]);
  // The first message in the old window survives the prepend. Restore its
  // position after React has inserted the new turns and before the next
  // paint. An animation frame scheduled from the request can run too soon.
  useLayoutEffect(() => {
    const mark = bookmark.current;
    if (!mark || extra?.id !== mark.id) return;
    bookmark.current = null;
    const list = listRef.current;
    if (mark.id !== id || !list?.contains(mark.first)) return;
    const top = mark.first.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop += top - mark.top;
    prepending.current = (active?.messages.length ?? 0) > mark.count;
  }, [id, extra, active?.messages.length, listRef]);
  // Navigation carries only titles and per-user marks. One visible thread
  // owns one newest window. Cache across pinning, renaming and route changes.
  const requireRemote = !!id && (!recent || recent.summaryOnly === true) && !streaming;
  const needed = requireRemote && (!initial || stamp > synced);
  const attempted = useRef(0);
  useEffect(() => {
    if (!id || !requireRemote || (!needed && attempted.current === attempt)) return;
    attempted.current = attempt;
    let current = true;
    setFailure(undefined);
    void safeAction(() => readChatWindowAction(workspaceId, id), {
      locale,
      retries: 0,
    }).then((outcome) => {
      if (!current) return;
      if (!outcome.ok) setFailure(outcome.error);
      else if ("error" in outcome.value) setFailure(outcome.value.error);
      else setRemote(outcome.value.thread);
    });
    return () => {
      current = false;
    };
  }, [workspaceId, id, requireRemote, needed, stamp, attempt, locale]);
  const more =
    !!active &&
    (active.messageCount ?? 0) > active.messages.length &&
    !!active.messages.length &&
    !(extra?.id === id && extra.done);
  const loadEarlier = async () => {
    if (!id || !active || !more || loadingMore) return;
    const generation = epoch.current;
    setLoadingMore(true);
    const result = await safeAction(
      () => readChatWindowAction(workspaceId, id, active.messages[0].id),
      { locale, retries: 0 },
    );
    if (generation !== epoch.current) return;
    setLoadingMore(false);
    if (!result.ok) return toast.error(result.error);
    if ("error" in result.value) return toast.error(result.value.error);
    const earlier = result.value.thread.messages;
    const list = listRef.current;
    const first = list?.querySelector<HTMLElement>("[data-message-role]");
    if (list && first) {
      bookmark.current = {
        id, first, count: active.messages.length,
        top: first.getBoundingClientRect().top - list.getBoundingClientRect().top,
      };
    }
    setExtra({
      id,
      messages: mergeWindows(earlier, active.messages),
      done: earlier.length === 0,
    });
  };

  // Keep an old answer's receipt current after Undo / Save as database.
  const refreshMessage = async (messageId: string) => {
    if (!id || !active) return;
    if (!recent || recent.summaryOnly) retry((n) => n + 1);
    if (
      !extra ||
      extra.id !== id ||
      initial?.messages.some((m) => m.id === messageId)
    )
      return;
    const i = active.messages.findIndex((m) => m.id === messageId);
    if (i < 0) return;
    const before = active.messages[i + 1]?.id;
    const generation = epoch.current;
    const res = await safeAction(
      () => readChatWindowAction(workspaceId, id, before),
      { locale, retries: 0 },
    );
    if (generation !== epoch.current) return;
    if (!res.ok) return toast.error(res.error);
    if ("error" in res.value) return toast.error(res.value.error);
    const changes = new Map(res.value.thread.messages.map((m) => [m.id, m]));
    setExtra((old) =>
      old?.id === id
        ? { ...old, messages: old.messages.map((m) => changes.get(m.id) ?? m) }
        : old,
    );
  };
  function updateMessage(messageId: string, change: (message: PanelMessage) => PanelMessage) {
    const update = <T extends { id: string; messages: PanelMessage[] }>(old: T | undefined) => {
      if (!old || old.id !== id || !old.messages.some(message => message.id === messageId)) return old;
      return { ...old, messages: old.messages.map(message => message.id === messageId ? change(message) : message) };
    };
    setRemote(update);
    setExtra(update);
  }
  return {
    active,
    recordFeedback(messageId: string, helpful: boolean | null) {
      updateMessage(messageId, message => ({ ...message, helpful }));
    },
    recordSavedNote(messageId: string, pageId: string, title: string) {
      updateMessage(messageId, message => withSavedNote(message, pageId, title));
    },
    async readLatest(threadId: string) {
      const result = await safeAction(() => readChatWindowAction(workspaceId, threadId), {locale,retries:0});
      if (!result.ok || "error" in result.value) return;
      const snapshot = result.value.thread;
      // Apply with the optimistic-to-saved handoff in one React transition.
      return () => setRemote(snapshot);
    },
    loading: requireRemote && !active && !failure,
    failure: requireRemote && !active ? failure : undefined,
    retry: () => retry((n) => n + 1),
    more,
    loadEarlier,
    loadingMore,
    prepending,
    refreshMessage,
  };
}
