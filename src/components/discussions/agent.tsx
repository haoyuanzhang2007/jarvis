"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, RotateCcw, Square } from "lucide-react";
import { AgentTimeline } from "../agent-timeline";
import { AgentChanges } from "../agent-changes";
import { AgentSuggestions } from "../agent-suggestions";
import { notifyDiscussion } from "@/lib/discussion-updates";
import { DiscussionAgentAvatar } from "../custom-agents-context";
import { Markdown } from "../markdown";
import { OPEN_CHAT_EVENT } from "../topbar/chat-bridge";
import type { Assignment, Answer, DiscussionLog } from "@/lib/discussion-agent";
import {
  useDiscussion,
  recoverTurn,
  recallTask,
  useTurn,
  stopTurn,
  startTurn,
  undoTurn,
} from "./client";

function WorkLog({ threadId }: { threadId?: string }) {
  const { zh, pageId, leaveForLog } = useDiscussion();
  if (!threadId) return null;
  return (
    <button
      className="disc-work-log focus-ring"
      type="button"
      onClick={() => {
        leaveForLog();
        window.dispatchEvent(
          new CustomEvent(OPEN_CHAT_EVENT, {
            detail: { threadId, discussionPageId: pageId },
          }),
        );
      }}
    >
      {zh ? "查看工作记录" : "Open work log"}
      <ArrowUpRight aria-hidden />
    </button>
  );
}

export function AgentReply({
  body,
  answer,
}: {
  body: string;
  answer: Answer & { log?: DiscussionLog };
}) {
  const scope = useDiscussion();
  const { workspaceId, pageId, locale, zh, slug } = scope;
  const [busy, setBusy] = useState(false);
  const { log, threadId, messageId } = answer;
  const undo = async (id?: string) => {
    if (!log || busy) return;
    setBusy(true);
    try {
      await undoTurn(scope, threadId, messageId, log.changes, id);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="disc-assistant">
      {log && (
        <AgentTimeline
          zh={zh}
          steps={log.steps}
          decision={log.decision}
          elapsedMs={log.elapsedMs}
          interrupted={answer.interrupted}
          slug={slug}
        />
      )}
      <Markdown
        text={body}
        slug={slug}
        locale={locale}
        compact
        loadImages={false}
        visuals={{ workspaceId, pageId, messageId: messageId || undefined }}
      />
      {log?.suggestions?.length && threadId && messageId ? (
        <AgentSuggestions
          workspaceId={workspaceId}
          threadId={threadId}
          messageId={messageId}
          suggestions={log.suggestions}
          changes={log.changes}
          locale={locale}
          slug={slug}
          busy={busy}
          refresh={() => {
            scope.refresh(true);
            notifyDiscussion(pageId, false);
          }}
        />
      ) : null}
      {!!log?.changes.length && (
        <AgentChanges
          changes={log.changes}
          workspaceId={workspaceId}
          slug={slug}
          locale={locale}
          busy={busy}
          onUndo={threadId && messageId ? undo : undefined}
        />
      )}
      <WorkLog threadId={threadId} />
    </div>
  );
}

export function Working({
  job,
  rootId,
  commentId,
  resolved,
}: {
  job: Assignment;
  rootId: string;
  commentId: string;
  resolved: boolean;
}) {
  const scope = useDiscussion();
  const { zh, locale, slug, pageId, workspaceId, refresh } = scope;
  const live = useTurn(job.id);
  const [expired, setExpired] = useState(false);
  const { id, status, started } = job;
  useEffect(() => {
    if (status !== "running" || live?.working || expired) return;
    let cancelled = false;
    const update = async () => {
      if (document.visibilityState !== "visible") return;
      if (recallTask(started)) {
        const ok = await recoverTurn({ workspaceId, commentId, id });
        if (cancelled) return;
        if (!ok) setExpired(true);
      }
      if (!cancelled) refresh();
    };
    if (recallTask(started)) void update();
    const interval = setInterval(() => void update(), 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [
    refresh,
    workspaceId,
    commentId,
    id,
    status,
    started,
    expired,
    live?.working,
  ]);
  const running =
    live?.working || (!live && job.status === "running" && !expired);
  const failed = !running && (live?.error || job.status === "failed");
  const last =
    live?.error ||
    job.reason ||
    (failed
      ? zh
        ? "执行中断"
        : "The task was interrupted"
      : job.status === "stopped"
        ? zh
          ? "已停止"
          : "Stopped"
        : job.status === "queued" && !live
          ? zh
            ? "任务尚未开始"
            : "Task not started"
          : zh
            ? "正在同步回复…"
            : "Saving reply…");
  const ticket = { workspaceId, commentId, id: job.id };
  const canRun =
    !resolved &&
    !running &&
    !live?.changes.length &&
    ((job.status === "queued" && !live?.started) ||
      job.status === "stopped" ||
      job.status === "failed");
  return (
    <div className="disc-entry disc-live" aria-busy={running}>
      <div className="disc-author">
        <DiscussionAgentAvatar id={job.agentId} motion={
          !running ? "idle" :
          live?.steps.some(step => step.kind === "tool" && step.state === "started") ? "tool" :
          live?.text ? "replying" : "thinking"
        } />
        <strong>{job.name}</strong>
        {running && (
          <button
            className="disc-work-log focus-ring"
            type="button"
            disabled={live?.stopping || !!(live && !live.started)}
            onClick={() => void stopTurn(ticket, zh)}
          >
            <Square fill="currentColor" />
            {zh ? "停止" : "Stop"}
          </button>
        )}
      </div>
      <div className="disc-assistant">
        {running && (
          <AgentTimeline
            zh={zh}
            steps={live?.steps ?? []}
            responding={!!live?.text}
            decision={live?.decision}
            reviewer={live?.reviewer}
            live
            slug={slug}
          />
        )}
        {live?.text && (
          <Markdown
            text={live.text}
            slug={slug}
            locale={locale}
            compact
            loadImages={false}
            visuals={{
              workspaceId,
              pageId,
              messageId: live.messageId,
              streaming: true,
            }}
          />
        )}
        {!!live?.changes.length && (
          <AgentChanges
            changes={live.changes}
            slug={slug}
            locale={locale}
            workspaceId={workspaceId}
            busy
          />
        )}
        {!running && (
          <div
            className="disc-agent-status"
            role="status"
            data-failed={!!failed}
          >
            <span>{last}</span>
            {expired && job.status === "running" && (
              <button
                className="disc-work-log focus-ring"
                type="button"
                onClick={() => setExpired(false)}
              >
                <RotateCcw />
                {zh ? "重新检查" : "Check again"}
              </button>
            )}
            {canRun && (
              <button
                className="disc-work-log focus-ring"
                type="button"
                onClick={() => {
                  setExpired(false);
                  void startTurn(scope, commentId, job, false, rootId);
                }}
              >
                <RotateCcw />
                {job.status === "queued"
                  ? zh
                    ? "开始执行"
                    : "Run"
                  : zh
                    ? "重试"
                    : "Retry"}
              </button>
            )}
          </div>
        )}
        <WorkLog threadId={live?.threadId ?? job.threadId} />
      </div>
    </div>
  );
}
