import { isAgentVerb } from "./agent-verbs";
import type { ActivityMeasure, AgentActivity } from "./agent-changes";

/** Transient transport state. Never include provider messages, IDs or tool arguments. */
export type LocalStage =
  | { phase: "checking" | "starting" | "thinking" | "resumed" }
  | { phase: "accepted"; connectionMs?: number; continued?: boolean }
  | { phase: "retrying"; attempt: number };

export const MAX_PROGRESS_PARTS = 16;
export const MAX_PROGRESS_TEXT = 2000;

/** User-visible commentary and provider-prepared summaries. The wire format
 * deliberately has no field for any private token stream or tool arguments. */
export type ProgressText = {
  kind: "summary" | "update";
  id: string;
  text: string;
  replace?: boolean;
};
export type AgentStep =
  | { kind: "summary" | "update"; id: string; text: string }
  | ({ kind: "tool" } & AgentActivity);
export type ProgressEvent =
  | { type: "progress"; event: ProgressText }
  | { type: "activity"; event: AgentActivity };
const units = new Set<ActivityMeasure["unit"]>([
  "pages",
  "blocks",
  "rows",
  "databases",
  "sources",
  "files",
  "characters",
  "properties",
  "messages",
]);
const nonnegative = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** Retain only observations from the local transport, never the reasoning
 * item or connection identifiers. Older conversations have no observations. */
export type LocalFeedback = {
  connectionMs?: number;
  continued?: boolean;
  thinking?: true;
};

export function readFeedback(input: unknown): LocalFeedback | undefined {
  if (!input || typeof input !== "object") return;
  const value = input as LocalFeedback;
  const receipt: LocalFeedback = {};
  if (nonnegative(value.connectionMs)) {
    receipt.connectionMs = value.connectionMs;
    receipt.continued = value.continued === true;
  }
  if (value.thinking === true) receipt.thinking = true;
  return receipt.connectionMs !== undefined || receipt.thinking ? receipt : undefined;
}

export function observeStage(prior: LocalFeedback | undefined, stage: LocalStage) {
  if (stage.phase === "thinking" && !prior?.thinking)
    return { ...prior, thinking: true as const };
  if (stage.phase === "accepted" && nonnegative(stage.connectionMs))
    return { ...prior, connectionMs: stage.connectionMs, continued: stage.continued === true };
  return prior;
}

function toolStep(input: AgentActivity): Extract<AgentStep, { kind: "tool" }> {
  const { name, state, label, pageId, viewId, elapsedMs, measure, unchanged } =
    input;
  const step: Extract<AgentStep, { kind: "tool" }> = {
    kind: "tool",
    name: name.slice(0, 96),
    state,
  };
  if (typeof label === "string" && label) step.label = label.slice(0, 160);
  if (typeof pageId === "string" && /^[\w-]{1,128}$/.test(pageId)) {
    step.pageId = pageId;
    if (typeof viewId === "string" && /^[\w-]{1,128}$/.test(viewId))
      step.viewId = viewId;
  }
  if (state !== "started" && nonnegative(elapsedMs)) step.elapsedMs = elapsedMs;
  if (state === "done" && unchanged === true) step.unchanged = true;
  else if (state === "done" && isAgentVerb(input.verb)) step.verb = input.verb;
  if (
    state === "done" &&
    measure &&
    units.has(measure.unit) &&
    nonnegative(measure.count)
  ) {
    const { count, total, unit } = measure;
    step.measure = { unit, count };
    if (nonnegative(total) && total > count) step.measure.total = total;
  }
  return step;
}
const trimText = (s: string) =>
  s.replace(/\0/g, "").slice(0, MAX_PROGRESS_TEXT);
export function updateSteps(
  steps: AgentStep[],
  input: ProgressEvent,
): AgentStep[] {
  if (input.type === "activity") {
    const step = toolStep(input.event);
    const { name, state } = step;
    const i =
      state === "started"
        ? -1
        : steps.findLastIndex(
            (s) =>
              s.kind === "tool" && s.name === name && s.state === "started",
          );
    if (i >= 0) {
      const prior = steps[i];
      if (!step.label && prior.kind === "tool" && prior.label)
        step.label = prior.label;
      return steps.map((entry, n) => (n === i ? step : entry));
    }
    return [...steps, step].slice(-72);
  }
  const { id, kind, text, replace } = input.event;
  if (!text) return steps;
  const i = steps.findIndex((s) => s.kind === kind && s.id === id);
  const prev = steps[i];
  const prior = prev && prev.kind !== "tool" && !replace ? prev.text : "";
  const content = trimText(prior + text);
  if (prev && prev.kind !== "tool" && prev.text === content) return steps;
  const entry: AgentStep = { kind, id, text: content };
  if (i < 0) {
    if (steps.filter((s) => s.kind !== "tool").length >= MAX_PROGRESS_PARTS)
      return steps;
    return [...steps, entry].slice(-72);
  }
  return steps.map((s, n) => (i === n ? entry : s));
}
export function readSteps(input: unknown): AgentStep[] {
  if (!Array.isArray(input)) return [];
  const result: AgentStep[] = [];
  for (const s of input.slice(0, 72)) {
    if (!s || typeof s !== "object") continue;
    if (
      s.kind === "tool" &&
      typeof s.name === "string" &&
      ["started", "done", "error"].includes(s.state)
    ) {
      result.push(toolStep(s));
    } else if (
      (s.kind === "summary" || s.kind === "update") &&
      typeof s.text === "string" &&
      s.text.trim() &&
      typeof s.id === "string"
    ) {
      result.push({
        kind: s.kind,
        id: s.id.slice(0, 128),
        text: trimText(s.text),
      });
    }
  }
  return result;
}
