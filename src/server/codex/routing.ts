import { predictPrompt } from "@/lib/codex-classifier";
import type { AiRuntimeConfig } from "@/lib/ai-provider";
import {
  routeCodex,
  defaultPolicy,
  decodeChoice,
  type TaskHint,
} from "@/lib/codex-routing";

/** Apply the owner's settings before cost checks, metering and execution.
 * This function never modifies the live account, origin or token budget. */
export function routedConfig(
  config: AiRuntimeConfig,
  hint: TaskHint,
  override?: unknown,
): AiRuntimeConfig {
  if (config.provider !== "codex") return config;
  const decision = routeCodex(
    config.routing ?? defaultPolicy(config.model),
    hint,
    decodeChoice(override),
  );
  return { ...config, model: decision.model, decision };
}
export function chatHint(input: {
  question: string;
  skillPageId?: unknown;
  meetingBlockId?:unknown;
  selection?: unknown;
  sourcePageIds?: unknown[];
  attachments?: unknown;
  databaseView?: unknown;
  readOnly?: boolean;
}): TaskHint {
  const selection =
    typeof input.selection === "object" &&
    input.selection &&
    "text" in input.selection &&
    typeof input.selection.text === "string"
      ? input.selection.text
      : "";
  const view = input.databaseView;
  const rows =
    view &&
    typeof view === "object" &&
    "selected" in view && Array.isArray(view.selected)&&view.selected.length?view.selected.length:
    view && typeof view==="object"&&"rowIds" in view &&
    Array.isArray(view.rowIds)
      ? view.rowIds.length
      : 0;
  return {
    prompt: input.question,
    prediction: input.skillPageId ? undefined : predictPrompt(input.question),
    task: input.meetingBlockId ? "meeting" : input.skillPageId ? "skill" : undefined,
    selection: !!input.selection,
    characters: input.question.length + selection.length,
    readOnly: input.readOnly,
    rows,
    pages: input.sourcePageIds?.length ?? 0,
    files: Array.isArray(input.attachments) ? input.attachments.length : 0,
  };
}
