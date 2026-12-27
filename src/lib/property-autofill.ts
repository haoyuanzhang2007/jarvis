import {
  normalizeAiAutofillConfig,
  parseAiAutofillConfig,
  validateAiAutofillConfig,
} from "./ai-autofill";

export const BASIC_AUTOFILL_TYPES = ["TEXT", "SELECT", "MULTI_SELECT"] as const;
export const TAG_PROMPT =
  "Categorize this page using the best matching existing option or options. Use only the page and its properties.";
type Field = { type: string; config: unknown };
type Choice = { id: string; name: string };
export type FillShape = { type: "SELECT" | "MULTI_SELECT"; options: Choice[] };

export function canConfigureAutofill(field: Field) {
  return (
    BASIC_AUTOFILL_TYPES.some((type) => type === field.type) &&
    !(field.config as { primary?: unknown } | null)?.primary
  );
}

/** Ordinary columns keep their own editor, defaults and options. Enabling
 * generation attaches a self-contained prompt, never a second write target. */
export function fieldAutofill(field: Field) {
  if (field.type === "AI_AUTOFILL") return field.config;
  if (!canConfigureAutofill(field)) return undefined;
  const raw = (field.config as { autofill?: unknown } | null)?.autofill;
  return raw &&
    typeof raw === "object" &&
    !Array.isArray(raw) &&
    !("targetPropertyId" in raw) &&
    "prompt" in raw
    ? raw
    : undefined;
}
export function hasAutofill(field: Field) {
  return field.type === "AI_AUTOFILL" || !!fieldAutofill(field);
}
export function fieldPrompt(field: Field) {
  return normalizeAiAutofillConfig(fieldAutofill(field)).prompt;
}
export function validBasicPrompt(raw: unknown) {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Object.keys(raw).some((key) => key !== "prompt") ||
    validateAiAutofillConfig(raw).length
  )
    return null;
  const parsed = parseAiAutofillConfig(raw);
  return parsed.ok ? { prompt: parsed.config.prompt } : null;
}

/** Option numbers are ephemeral. Keep ids private and refuse changes to the
 * option set between choosing the rows and obtaining a response. */
export function fillShape(field: Field): FillShape | undefined {
  const { type, config } = field;
  if (type !== "SELECT" && type !== "MULTI_SELECT") return;
  const values = (config as { options?: unknown } | null)?.options;
  const empty = { type, options: [] } as FillShape;
  if (!Array.isArray(values) || values.length > 500) return empty;
  const ids = new Set<string>();
  const options: Choice[] = [];
  for (const item of values) {
    const { id, name } = item ?? {};
    if (
      typeof id !== "string" ||
      !id ||
      id.length > 128 ||
      ids.has(id) ||
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 256
    )
      return empty;
    ids.add(id);
    options.push({ id, name });
  }
  return { type, options };
}
export function optionList(shape: FillShape) {
  return JSON.stringify(
    shape.options.map(({ name }, i) => ({ number: i + 1, name })),
  );
}

export function parseOptionResult(shape: FillShape, answer: string) {
  if (!answer.trim() || answer.length > 6000) return null;
  let picks: unknown;
  try {
    picks = JSON.parse(answer);
  } catch {
    return null;
  }
  if (
    !Array.isArray(picks) ||
    !picks.length ||
    picks.length > shape.options.length ||
    (shape.type === "SELECT" && picks.length !== 1) ||
    new Set(picks).size !== picks.length ||
    !picks.every(
      (n) => Number.isSafeInteger(n) && n > 0 && n <= shape.options.length,
    )
  )
    return null;
  const chosen = picks.map((n) => shape.options[n - 1]);
  const cell =
    shape.type === "SELECT"
      ? { optionId: chosen[0].id }
      : { optionIds: chosen.map((c) => c.id) };
  return { cell, display: chosen.map((c) => c.name).join(", ") };
}
