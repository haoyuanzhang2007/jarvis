"use client";

import { useCallback, useMemo } from "react";
import { readPreference, useDevicePreference, writePreference } from "../device-preferences";
import type { CommentNode } from "../comment-panel";

// Keep the earlier per-message read history. Manual markers and notification
// preferences belong to a whole discussion, never to the page or the agent.
function key(kind: "read" | "marked" | "muted", user: string, page: string) {
  return "latent:discussion:" + kind + "/" + user + "/" + page;
}

function ids(raw: string | null): Set<string> {
  if (raw) {
    try {
      const list: unknown = JSON.parse(raw);
      if (Array.isArray(list)) return new Set(list.filter(id => typeof id === "string"));
    } catch { /* Ignore a malformed device preference. */ }
  }
  return new Set();
}

function update(storage: string, add: boolean, values: string[]) {
  // Read again at the time of the action. A second window may just have
  // marked a different discussion on this page.
  const next = ids(readPreference(storage));
  for (const value of values) {
    if (add) next.add(value);
    else next.delete(value);
  }
  return writePreference(storage, JSON.stringify([...next].slice(-1000)));
}

export function repliesMuted(user: string, page: string, rootId: string) {
  return ids(readPreference(key("muted", user, page))).has(rootId);
}

export function unreadMessages(
  comments: readonly CommentNode[],
  seen: ReadonlySet<string>,
  marked: ReadonlySet<string>,
  muted: ReadonlySet<string>,
) {
  const unread = new Set<string>();
  for (const root of comments) {
    if (root.resolved) continue;
    if (marked.has(root.id)) unread.add(root.id);
    if (muted.has(root.id)) continue;
    for (const reply of root.replies) {
      if (reply.agent?.kind === "reply" && !seen.has(reply.id)) unread.add(reply.id);
    }
  }
  return unread;
}

function useIds(storage: string) {
  const raw = useDevicePreference(storage);
  return useMemo(() => ids(raw), [raw]);
}

export function useDiscussionReading(page: string, user: string, comments: CommentNode[]) {
  const readKey = key("read", user, page);
  const markKey = key("marked", user, page);
  const muteKey = key("muted", user, page);
  const seen = useIds(readKey);
  const marked = useIds(markKey);
  const muted = useIds(muteKey);
  const unread = useMemo(
    () => unreadMessages(comments, seen, marked, muted),
    [comments, seen, marked, muted],
  );
  const read = useCallback((id: string) => update(readKey, true, [id]), [readKey]);
  function readReplies(root: CommentNode) {
    const replies = root.replies.filter(r => r.agent?.kind === "reply").map(r => r.id);
    return !replies.length || update(readKey, true, replies);
  }
  function markUnread(root: CommentNode, value: boolean) {
    if (!value && !readReplies(root)) return false;
    return update(markKey, value, [root.id]);
  }
  function muteReplies(root: CommentNode, value: boolean) {
    // Unmuting should not announce all the replies that arrived while muted.
    if (!value && !readReplies(root)) return false;
    return update(muteKey, value, [root.id]);
  }
  return { unread, read, marked, muted, markUnread, muteReplies };
}
