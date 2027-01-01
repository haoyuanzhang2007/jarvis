"use client";

import { AgentStepRow } from "./agent-step";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Brain, ChevronRight, Link2, RotateCcw } from "lucide-react";
import { agentActivityText } from "@/lib/agent-changes";
import type { AgentStep, LocalFeedback, LocalStage } from "@/lib/agent-progress";
import {
  choiceName,
  type CodexDecision,
  type Target,
} from "@/lib/codex-routing";
import { DecisionBadge } from "./codex-choice";

export function workingTime(ms: number, zh: boolean) {
  const total = Math.max(1, Math.round(ms / 1000));
  const days = Math.floor(total / 86400),
    hours = Math.floor(total / 3600) % 24;
  const minutes = Math.floor(total / 60) % 60,
    seconds = total % 60;
  return [
    days && days + (zh ? " 天" : "d"),
    hours && hours + (zh ? " 小时" : "h"),
    minutes && minutes + (zh ? " 分" : "m"),
    seconds && seconds + (zh ? " 秒" : "s"),
  ]
    .filter(Boolean)
    .slice(0, 2)
    .join(" ");
}
function LiveTime({ zh }: { zh: boolean }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Date.now() - start), 1000);
    return () => clearInterval(timer);
  }, []);
  return elapsed < 1000 ? null : (
    <span className="ai-working-time">{workingTime(elapsed, zh)}</span>
  );
}

export type LiveStage = (
  | LocalStage
  | { phase: "preparing" | "sending" | "active" | "summary" | "update" }
) & { at: number };

function liveTitle(
  zh: boolean, stage: LiveStage | undefined, current: string | undefined,
  responding: boolean, reviewer?: Target,
) {
  if (stage?.phase === "retrying") return zh ? "正在重连" : "Reconnecting";
  if (current) return agentActivityText(current, zh);
  if (responding) return zh ? "正在回复" : "Replying";
  if (reviewer) return zh ? "正在复核" : "Reviewing";
  switch (stage?.phase) {
    case "preparing": return zh ? "准备对话" : "Preparing";
    case "sending": return zh ? "正在发送" : "Sending";
    case "checking":
    case "starting": return zh ? "连接 Codex" : "Connecting";
    case "accepted": return stage.continued
      ? (zh ? "已续接对话" : "Resumed chat")
      : (zh ? "已接收任务" : "Request accepted");
    case "thinking": return zh ? "思考中" : "Thinking";
    case "summary": return zh ? "思考摘要" : "Reasoning summary";
    case "update": return zh ? "进度更新" : "Updating";
    case "resumed": return zh ? "已恢复连接" : "Reconnected";
    default: return zh ? "处理中" : "Working";
  }
}

// Keep the detailed wait message for the initial connection and real
// delays. While reading, the heading and the page row already say what is
// happening. A third "tool running" line used to shift on every result.
function LiveDetail({ stage, zh, hasSteps, responding }: {
  stage: LiveStage;
  zh: boolean;
  hasSteps: boolean;
  responding: boolean;
}) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const idle = now - stage.at;
  const retry = stage.phase === "retrying";
  if (!retry && idle < 10000 && (responding || hasSteps || stage.phase === "thinking")) return null;
  const descriptions = {
    preparing: zh ? "正在准备页面和对话" : "Preparing page and conversation",
    sending: zh ? "正在提交本次请求" : "Submitting this request",
    checking: zh ? "检查登录、可用额度和模型" : "Checking account, limits and models",
    starting: zh ? "正在启动本轮对话" : "Starting this turn",
    accepted: zh ? "等待 Codex 回复" : "Waiting for Codex",
    thinking: zh ? "等待模型返回" : "Waiting for the model",
    resumed: zh ? "继续接收回复" : "Receiving the response",
    active: zh ? "等待下一步" : "Waiting for the next step",
    summary: zh ? "等待后续摘要" : "Waiting for more of the summary",
    update: zh ? "等待后续进度" : "Waiting for an update",
  };
  return (
    <div className="ai-live-detail" data-delayed={retry || idle >= 15000 || undefined}>
      {retry ? (
        <span role="status">{zh ? `连接中断，正在第 ${stage.attempt} 次重试` : `Connection interrupted. Retry ${stage.attempt}`}</span>
      ) : !hasSteps && !responding && <span>{descriptions[stage.phase]}</span>}
      {idle >= 10000 && <span>{zh ? `已 ${workingTime(idle, zh)} 无新进展` : `No update for ${workingTime(idle, zh)}`}</span>}
      {idle >= 30000 && <small>{zh ? "可以继续等待，或点击停止。已保存的更改会保留。" :
        "Keep waiting or use Stop. Saved changes will be kept."}</small>}
    </div>
  );
}

/** Keep activity visually separate from the answer and its change receipts. */
export function AgentTimeline({
  zh,
  steps,
  feedback,
  decision,
  live = false,
  finishLog,
  stage,
  responding = false,
  elapsedMs,
  menu,
  reviewer,
  interrupted,
  slug,
}: {
  slug?: string;
  zh: boolean;
  steps: AgentStep[];
  feedback?: LocalFeedback;
  decision?: CodexDecision;
  live?: boolean;
  finishLog?: "fold" | "keep";
  stage?: LiveStage;
  responding?: boolean;
  elapsedMs?: number;
  menu?: ReactNode;
  reviewer?: Target;
  interrupted?: boolean;
}) {
  const [expanded, setExpanded] = useState(live || finishLog === "keep");
  const id = useId();
  const hasSteps = steps.length > 0 || (!live && !!feedback);
  const connectionMs = feedback?.connectionMs;
  const hasSummary = steps.some(step => step.kind === "summary");
  const Connection = feedback?.continued ? RotateCcw : Link2;
  const calls = steps.filter((step) => step.kind === "tool");
  const current = calls.findLast((step) => step.state === "started");
  const action = current && expanded && stage?.phase !== "retrying"
    ? (zh ? "调用工具" : "Using tools")
    : liveTitle(zh, stage, current?.name, responding, reviewer);
  const title = live ? (
    <>
      <span className="ai-signal" aria-hidden><i /><i /><i /></span>
      <span className="ai-live-action" role="status" title={action}>
        <span key={action}>{action}</span>
      </span>
      <LiveTime zh={zh} />
    </>
  ) : (
    <>
      <span>
        {interrupted
          ? zh
            ? "已中断"
            : "Interrupted"
          : typeof elapsedMs === "number" && Number.isFinite(elapsedMs)
            ? (zh ? "用时 " : "Worked for ") + workingTime(elapsedMs, zh)
            : zh
              ? "处理过程"
              : "Activity"}
      </span>
      {hasSummary && !expanded && (
        <span className="ai-summary-mark" title={zh ? "查看思考摘要" : "Show reasoning summary"}>
          <Brain aria-hidden /><span className="sr-only">{zh ? "思考摘要" : "Reasoning summary"}</span>
        </span>
      )}
      {calls.length > 0 && (
        <span className="ai-call-count">
          {calls.length}
          {zh ? " 次调用" : calls.length === 1 ? " tool call" : " tool calls"}
        </span>
      )}
    </>
  );
  return (
    <div className="ai-timeline" data-live={live || undefined}
      data-phase={live ? stage?.phase : undefined} data-interrupted={interrupted || undefined}>
      <div className="ai-timeline-heading">
        <button
          className="ai-timeline-toggle focus-ring"
          type="button"
          disabled={!hasSteps}
          onClick={() => setExpanded(!expanded)}
          aria-expanded={hasSteps ? expanded : undefined}
          aria-controls={hasSteps ? id : undefined}
        >
          {title}
          {hasSteps && <ChevronRight aria-hidden />}
        </button>
        {decision ? (
          <DecisionBadge decision={decision} zh={zh} />
        ) : reviewer ? (
          <span className="truncate">{choiceName(reviewer)}</span>
        ) : live && !stage && !hasSteps && !responding ? (
          <span className="truncate">
            {zh ? "正在连接 Codex" : "Connecting to Codex"}
          </span>
        ) : null}
        {menu && (
          <span className="ms-auto flex shrink-0 items-center">{menu}</span>
        )}
      </div>
      {hasSteps && (
        <div
          className="ai-timeline-fold"
          id={id}
          data-expanded={expanded}
          data-finish={finishLog === "fold" && steps.length > 0 || undefined}
          inert={!expanded}
          aria-hidden={!expanded}
        >
          <div>
            {!live && feedback && (
              <div className="ai-receipt">
                {connectionMs !== undefined && (
                  <span data-continuation={feedback.continued || undefined}>
                    <Connection aria-hidden />
                    {feedback.continued
                      ? (zh ? "已续接原会话" : "Continued conversation")
                      : (zh ? "已连接本机 Codex" : "Connected to local Codex")}
                    {" · "}{connectionMs < 1000
                      ? (connectionMs || "<1") + (zh ? " 毫秒" : " ms")
                      : Math.round(connectionMs / 100) / 10 + (zh ? " 秒" : " s")}
                  </span>
                )}
                {feedback.thinking && !hasSummary && (
                  <span><Brain aria-hidden />{zh
                    ? "Codex 报告了思考状态，未返回文字摘要"
                    : "Codex reported reasoning without a written summary"}</span>
                )}
              </div>
            )}
            <ol>
              {steps.map((step, i) => (
                <AgentStepRow
                  key={
                    step.kind === "tool" ? step.name + i : step.kind + step.id
                  }
                  step={step}
                  slug={slug}
                  zh={zh}
                  live={live}
                  writing={live && !responding && i === steps.length - 1 &&
                    (stage?.phase === "summary" || stage?.phase === "update")}
                />
              ))}
            </ol>
          </div>
        </div>
      )}
      {live && stage && !reviewer && (
        <LiveDetail stage={stage} zh={zh} hasSteps={hasSteps} responding={responding} />
      )}
    </div>
  );
}
