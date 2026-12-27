/** The existing account stays on Light until its owner changes a preference.
 * Every turn specifies the exact effort in both the thread and the turn. */
export const CODEX_DEFAULT_MODEL = "gpt-6.3-astra";
export const CODEX_LIGHT = "low";
export const CODEX_PROVIDER_LABEL = "Codex · ChatGPT";
export const CODEX_EFFORTS = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
] as const;
export type CodexEffort = (typeof CODEX_EFFORTS)[number];
export const effortLabels: Record<CodexEffort, string> = {
  minimal: "Minimal",
  low: "Light",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
  ultra: "Ultra",
  persistent: "Persistent",
};
export function isEffort(value: unknown): value is CodexEffort {
  return typeof value === "string" && CODEX_EFFORTS.some((e) => e === value);
}
export type CodexModel = { id: string; label: string; efforts: CodexEffort[] };
export type CodexWindow = {
  usedPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
};
export type CodexStatus = {
  models: CodexModel[];
  windows: CodexWindow[];
  resetCredits?: { count: number; firstExpiry: number | null };
  available: boolean;
};
export function codexName(model: string) {
  return model
    .replace(/^gpt-/i, "GPT-")
    .replace(/-([a-z])(\w*)/gi, (_, c, word) => " " + c.toUpperCase() + word);
}
export function codexModelLabel(
  model: string,
  effort: CodexEffort = CODEX_LIGHT,
) {
  return codexName(model) + " · " + effortLabels[effort];
}
