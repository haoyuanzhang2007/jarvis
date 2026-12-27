"use client";

import { repliesMuted, type useDiscussionReading } from "./reading";
import { announceNotice } from "../desktop-notices";
import { inboxChanged } from "@/lib/inbox-events";
import { notifyDiscussion } from "@/lib/discussion-updates";
export { notifyDiscussion, subscribeToReplies } from "@/lib/discussion-updates";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { Assignment, DiscussionLog } from "@/lib/discussion-agent";
import type { CommentNode, CommentAuthor } from "../comment-panel";
import type { Target } from "@/lib/codex-routing";
import { parseDecision } from "@/lib/codex-routing";
import { consumeChat } from "@/lib/chat-stream";
import { updateSteps } from "@/lib/agent-progress";
import { flushLivePages, syncAgentPages } from "@/lib/live-pages";
import { safeAction } from "@/lib/actions-client";
import { undoAgentChangesAction } from "@/server/actions/agent";
import { toast } from "sonner";

export type Entry = CommentNode | CommentNode["replies"][number];
export type DiscussionScope = ReturnType<typeof useDiscussionReading> & {
  workspaceId: string;
  pageId: string;
  locale: string;
  zh: boolean;
  slug: string;
  canComment: boolean;
  review?: import("./review-store").Review | null;
  viewer: CommentAuthor;
  stale: Set<string>;
  refresh: (layout?: boolean) => void;
  leaveForLog: () => void;
  highlight: (id: string | null) => void;
  jump: (item: CommentNode) => void;
  resolved: (id: string, done: boolean) => void;
  receive?: (snapshot: import("./document").DiscussionSnapshot) => void;
};
export const Scope = createContext<DiscussionScope | null>(null);
export const useDiscussion = () => useContext(Scope)!;

export type Ticket = { workspaceId: string; commentId: string; id: string };
type Progress = DiscussionLog & {
  text: string;
  reviewer?: Target;
  messageId?: string;
  error?: string;
  working: boolean;
  started: boolean;
  stopping?: boolean;
  threadId?: string;
};

// Keep an active turn independent of a popover, page or sidebar's lifetime.
// An explicit stop is the only UI action that cancels a discussion task.
const events = new EventTarget();
const turns = new Map<string, Progress>();
export function useTurn(id: string) {
  return useSyncExternalStore(
    (callback) => {
      events.addEventListener(id, callback);
      return () => events.removeEventListener(id, callback);
    },
    () => turns.get(id),
    () => undefined,
  );
}
export const isActive = (id: string) => !!turns.get(id)?.working;
const request = (
  ticket: Ticket,
  action: "stop" | "run" | "retry" | "recover",
) =>
  fetch("/api/chat/discussion", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-latent-discussion": "1",
      accept: "application/x-ndjson",
    },
    body: JSON.stringify({ ...ticket, action }),
  });
function patch(id: string, next: Partial<Progress>) {
  const current = turns.get(id);
  if (!current) return;
  turns.set(id, { ...current, ...next });
  events.dispatchEvent(new Event(id));
}

export async function stopTurn(ticket: Ticket, zh: boolean) {
  patch(ticket.id, { stopping: true });
  try {
    if (!(await request(ticket, "stop")).ok) throw new Error();
  } catch {
    toast.message(
      zh ? "当前任务可能已结束。" : "This task may already have ended.",
    );
    patch(ticket.id, { stopping: false });
  }
}
const recovering = new Map<string, Promise<boolean>>();
export function recoverTurn(ticket: Ticket) {
  let work = recovering.get(ticket.id);
  if (!work) {
    work = request(ticket, "recover")
      .then((response) => response.ok)
      .catch(() => false)
      .finally(() => recovering.delete(ticket.id));
    recovering.set(ticket.id, work);
  }
  return work;
}
export const recallTask = (started?: number) =>
  Date.now() - (started ?? 0) > 300_000;

export async function startTurn(
  scope: Pick<DiscussionScope, "pageId" | "zh" | "workspaceId" | "viewer">,
  commentId: string,
  job: Assignment,
  flushed = false,
  rootId = commentId,
) {
  const { workspaceId, zh, pageId } = scope;
  const { id } = job;
  if (isActive(id)) return;
  const ticket = { workspaceId, commentId, id };
  const initial: Progress = {
    text: "",
    changes: [],
    steps: [],
    elapsedMs: 0,
    working: true,
    started: false,
  };
  turns.set(id, initial);
  events.dispatchEvent(new Event(id));
  const pages = new Set<string>();
  let text = "",
    frame = 0;
  try {
    if (!flushed && !(await flushLivePages([pageId]))) {
      patch(id, {
        error: zh
          ? "请先保存或恢复草稿。"
          : "Save or recover the pending draft first.",
      });
      return;
    }
    const response = await request(
      ticket,
      job.status === "queued" ? "run" : "retry",
    );
    if (!response.ok) {
      const message = await response.json().catch(() => null);
      patch(id, {
        error:
          message?.error ||
          (zh ? "未能开始执行。" : "Could not start this task."),
      });
      return;
    }
    patch(id, {
      started: true,
      threadId: response.headers.get("x-latent-thread") ?? undefined,
    });
    await consumeChat(response, (event) => {
      const value = turns.get(id);
      if (!value) return;
      switch (event.type) {
        case "review":
          patch(id, { reviewer: event.reviewer });
          break;
        case "model":
          patch(id, {
            decision: parseDecision(event.decision),
            messageId: event.messageId,
            reviewer: undefined,
          });
          break;
        case "activity":
        case "progress":
          patch(id, { steps: updateSteps(value.steps, event) });
          break;
        case "change": {
          const change = event.change;
          if (change.pageId) pages.add(change.pageId);
          if (change.source) pages.add(change.source.id);
          patch(id, { changes: [...value.changes, change] });
          break;
        }
        case "text":
          text += event.delta;
          if (!frame)
            frame = requestAnimationFrame(() => {
              frame = 0;
              patch(id, { text });
            });
          break;
        case "error":
          patch(id, { error: event.error });
          break;
      }
    });
    const final=turns.get(id);
    if (final && !final.stopping && !final.error && text.trim() &&
        !repliesMuted(scope.viewer.id, pageId, rootId)) {
      announceNotice({ workspaceId, pageId, kind: "reply" });
    }
  } catch {
    patch(id, {
      error: zh
        ? "连接中断，正在检查工作记录。"
        : "Connection interrupted. Checking the work log.",
    });
  } finally {
    if (frame) cancelAnimationFrame(frame);
    try {
      if (pages.size && !(await syncAgentPages([...pages])))
        toast.message(
          zh
            ? "已保留当前草稿，请重开页面查看 AI 修改。"
            : "Your draft was kept. Reopen the page to review AI changes.",
        );
    } finally {
      patch(id, { working: false, text, stopping: false });
      notifyDiscussion(pageId);
      inboxChanged(workspaceId);
      const final = turns.get(id);
      setTimeout(() => {
        if (turns.get(id) === final) {
          turns.delete(id);
          events.dispatchEvent(new Event(id));
        }
      }, 60_000);
    }
  }
}

export async function undoTurn(
  scope: Pick<DiscussionScope,"workspaceId"|"pageId"|"zh"|"refresh">,
  threadId: string,
  messageId: string,
  changes: DiscussionLog["changes"],
  changeId?: string,
) {
  const { workspaceId, zh } = scope;
  const ids = changes.flatMap((c) =>
    [c.pageId, c.source?.id].filter((id): id is string => !!id),
  );
  if (!(await flushLivePages(ids))) {
    toast.error(
      zh ? "请先保存或恢复草稿。" : "Save or recover the pending draft first.",
    );
    return;
  }
  const res = await safeAction(
    () => undoAgentChangesAction(workspaceId, threadId, messageId, changeId),
    { retries: 0 },
  );
  if (!res.ok) toast.error(res.error);
  else if ("error" in res.value) toast.error(res.value.error);
  else {
    const synced = await syncAgentPages(res.value.pages);
    if (!synced)
      toast.message(
        zh
          ? "已撤销，保留了当前草稿。"
          : "Changes undone. Your draft was kept.",
      );
    else toast.success(zh ? "已撤销更改" : "Changes undone");
    scope.refresh(true);
    notifyDiscussion(scope.pageId, false);
  }
}
