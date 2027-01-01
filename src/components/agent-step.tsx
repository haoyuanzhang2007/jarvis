import { DUR } from "@/lib/design-tokens";
import { ProgressEquation } from "./assistant-equation";
import Link from "next/link";
import { memo } from "react";
import {
  Brain,
  Check,
  CircleAlert,
  CircleStop,
  FileText,
  Globe,
  MessageSquare,
  NotebookPen,
  Paperclip,
  PenLine,
  Search,
  SquareCheck,
  Table2,
  Zap,
} from "lucide-react";
import {
  agentActivityText,
  agentGroup,
  type ActivityMeasure,
} from "@/lib/agent-changes";
import type { AgentStep } from "@/lib/agent-progress";
import { changeName, completedActivityText } from "@/lib/agent-verbs";

const icons = {
  memory: Brain,
  skill: Zap,
  file: Paperclip,
  database: Table2,
  comment: MessageSquare,
  project: SquareCheck,
  page: FileText,
};

/** Pick a motion by the operation, independently of its translated caption.
 * A read and a write on the same page should be recognisable at a glance. */
export function operationFor(name: string) {
  if (name.startsWith("search_") || name === "get_backlinks") return "search";
  if (name.startsWith("query_") || name === "get_database_schema") return "query";
  if (/^(read_|get_page|inspect_|list_)/.test(name)) return "read";
  if (/^(edit_|update_|create_|append_|format_|insert_|transfer_|suggest_|block_manage|import_)/.test(name))
    return "write";
  return "call";
}

const units: Record<ActivityMeasure["unit"], [string, string]> = {
  blocks: ["block", "个内容块"],
  pages: ["page", "个页面"],
  databases: ["database", "个数据库"],
  properties: ["property", "个属性"],
  rows: ["row", "行"],
  sources: ["source", "个来源"],
  files: ["file", "个文件"],
  messages: ["message", "条消息"],
  characters: ["character", "个字符"],
};
function measureText({ unit, count, total }: ActivityMeasure, zh: boolean) {
  const [en, cn] = units[unit];
  const amount = total ? count + (zh ? " / " : " of ") + total : count;
  const plural = en === "property" ? "properties" : en + "s";
  return amount + " " + (zh ? cn : (total ?? count) === 1 ? en : plural);
}

function toolTime(ms: number, zh: boolean) {
  if (ms < 1000) return (ms || "<1") + (zh ? " 毫秒" : " ms");
  return Math.round(ms / 100) / 10 + (zh ? " 秒" : " s");
}

// Keep links and HTML inert. Only the bounded, trust-disabled math renderer
// produces markup. Incomplete streamed delimiters remain ordinary text.
function mathText(text: string) {
  return text.split(/(\\\(.+?\\\)|\\\[.+?\\\]|\$\$.+?\$\$|(?<![\w\\$])\$(?!\d+(?:[,.]\d+)?\s)[^\s$][^$]*?\$(?![\w$]))/g).map((part, i) => {
    if (!(i % 2)) return part;
    const edge = part.startsWith("$") && !part.startsWith("$$") ? 1 : 2;
    const source = part.slice(edge, -edge).trim();
    if (/^[+-]?\d+(?:[.,]\d+)?$/.test(source)) return source;
    return <ProgressEquation key={i} latex={source} fallback={part} />;
  });
}

function emphasis(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, i) => {
    if (!(i % 2)) return mathText(part);
    return part.startsWith("**") ? (
      <b key={i}>{mathText(part.slice(2, -2))}</b>
    ) : (
      <code key={i}>{part.slice(1, -1)}</code>
    );
  });
}

function ProgressNote({ text }: { text: string }) {
  return text
    .trim()
    .split(/\r?\n+/)
    .map((line, index) => {
      const trimmed = line.trim();
      const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
      if (heading) {
        const Tag = heading[1].length <= 2 ? "h4" : "h5";
        return <Tag key={index}>{emphasis(heading[2])}</Tag>;
      }
      const title = /^\*\*([^*]+)\*\*$/.exec(trimmed);
      if (title) return <h4 key={index}>{emphasis(title[1])}</h4>;
      return trimmed ? <p key={index}>{emphasis(trimmed)}</p> : null;
    });
}

export const AgentStepRow = memo(function AgentStepRow({
  step,
  zh,
  live,
  writing,
  slug,
}: {
  step: AgentStep;
  zh: boolean;
  live: boolean;
  writing?: boolean;
  slug?: string;
}) {
  if (step.kind !== "tool") {
    const summary = step.kind === "summary";
    const Icon = summary ? Brain : NotebookPen;
    return (
      <li className="ai-public-step" data-summary={summary || undefined} data-writing={writing || undefined}>
        <span className="ai-step-icon" aria-hidden><Icon /></span>
        <div>
          <span className="ai-step-kind">
            {summary
              ? zh
                ? "思考摘要"
                : "Reasoning summary"
              : zh
                ? "进度说明"
                : "Progress update"}
          </span>
          <ProgressNote text={step.text} />
        </div>
      </li>
    );
  }

  const operation = operationFor(step.name);
  const Icon = step.name === "search_web" ? Globe
    : operation === "search" ? Search
    : operation === "write" ? PenLine
    : operation === "query" ? Table2
    : icons[agentGroup(step.name)];
  const failed = step.state === "error";
  const active = step.state === "started" && live;
  const stopped = step.state === "started" && !live;
  const Status = failed ? CircleAlert : stopped ? CircleStop : Check;
  const action = agentActivityText(step.name, zh);
  let caption = action;
  if (failed)
    caption = zh ? action.replace(/^正在/, "未能") : "Failed · " + action;
  else if (stopped)
    caption = zh ? action.replace(/^正在/, "已停止") : "Stopped · " + action;
  else if (step.unchanged) caption = zh ? action.replace(/^正在/, "") : action;
  else if (!active) {
    caption = step.verb
      ? changeName({ tool: step.name, verb: step.verb }, zh)
      : (completedActivityText(step.name, zh) ??
        (zh ? action.replace(/^正在/, "已") : "Completed · " + action));
  }
  const href =
    slug && step.pageId
      ? "/w/" +
        encodeURIComponent(slug) +
        "/" +
        step.pageId +
        (step.viewId ? "?v=" + step.viewId : "")
      : null;
  const text = step.label || (href ? (zh ? "无标题" : "Untitled") : "");
  return (
    <li
      className="ai-tool-step"
      data-operation={operation}
      data-done={step.state === "done" || undefined}
      data-quick={step.state === "done" && (step.elapsedMs ?? 0) < DUR.base || undefined}
      data-active={active || undefined}
      data-failed={failed || undefined}
      data-stopped={stopped || undefined}
    >
      <span className="ai-step-icon" aria-hidden>
        <Icon />
        <i />
      </span>
      <div className="ai-tool-body">
        <div className="ai-tool-caption">
          <span className="ai-tool-verb">{caption}</span>
          {href ? (
            <Link
              className="ai-step-resource focus-ring"
              title={text}
              prefetch={false}
              href={href}
            >
              {text}
            </Link>
          ) : text ? (
            <span className="ai-step-resource" title={text}>
              {text}
            </span>
          ) : null}
          {active
            ? <span className="ai-step-pulse" aria-hidden />
            : <Status className="ai-step-status" aria-hidden />}
        </div>
        <div className="ai-tool-details">
          <code>{step.name}</code>
          {step.unchanged && <span>{zh ? "无改动" : "No changes"}</span>}
          {step.measure && <span>{measureText(step.measure, zh)}</span>}
          {step.elapsedMs != null && (
            <span>{toolTime(step.elapsedMs, zh)}</span>
          )}
        </div>
      </div>
    </li>
  );
});
