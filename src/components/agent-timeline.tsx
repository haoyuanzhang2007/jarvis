"use client";

import { AgentStepRow } from "./agent-step";
import { useEffect, useId, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { agentActivityText } from "@/lib/agent-changes";
import type { AgentStep } from "@/lib/agent-progress";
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

/** Keep activity visually separate from the answer and its change receipts. */
export function AgentTimeline({
  zh,
  steps,
  decision,
  live = false,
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
  decision?: CodexDecision;
  live?: boolean;
  responding?: boolean;
  elapsedMs?: number;
  menu?: ReactNode;
  reviewer?: Target;
  interrupted?: boolean;
}) {
  const [expanded, setExpanded] = useState(live);
  const id = useId();
  const hasSteps = steps.length > 0;
  const calls = steps.filter((step) => step.kind === "tool");
  const current = calls.findLast((step) => step.state === "started");
  const title = live ? (
    <>
      <span className="ai-live-action" role="status">
        {current
          ? agentActivityText(current.name, zh)
          : responding
            ? zh
              ? "正在回复"
              : "Replying"
            : steps.at(-1)?.kind === "summary"
              ? zh
                ? "思考中"
                : "Thinking"
              : zh
                ? "正在处理"
                : "Working"}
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
      {calls.length > 0 && (
        <span className="ai-call-count">
          {calls.length}
          {zh ? " 次调用" : calls.length === 1 ? " tool call" : " tool calls"}
        </span>
      )}
    </>
  );
  return (
    <div className="ai-timeline" data-live={live || undefined}>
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
          <span className="truncate" role="status">
            {zh ? "复核中" : "Reviewing"} · {choiceName(reviewer)}
          </span>
        ) : live && !hasSteps && !responding ? (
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
          inert={!expanded}
          aria-hidden={!expanded}
        >
          <div>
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
                />
              ))}
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}
