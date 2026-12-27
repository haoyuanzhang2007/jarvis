import { fitToBudget } from "@/lib/ai-context";

export const HISTORY_TURN_LIMIT = 50;
export const DEFAULT_CONTEXT_BUDGET = 1024;
export const MAX_CONTEXT_BUDGET = 8192;
export const MIN_CONTEXT_BUDGET = 0;

export function clampContextBudget(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(MAX_CONTEXT_BUDGET, Math.max(0, Math.floor(value)))
    : DEFAULT_CONTEXT_BUDGET;
}

/** Same estimator on the server and in the composer. Only the numeric
 * preference crosses the wire. Conversation text comes from scoped rows. */
export function fitConversation(
  turns: readonly { id: string; role?: string | null; body: string }[],
  maxTokens: number,
) {
  const chunks = turns.slice(-HISTORY_TURN_LIMIT).map(({ id, role, body }) => ({
    id,
    text: (role === "assistant" ? "Assistant: " : "User: ") + body,
  }));
  return fitToBudget(chunks, {
    maxTokens: clampContextBudget(maxTokens),
    priorityOf: (_chunk, index) => index,
  });
}

