"use client";

import {parseDecision,type CodexDecision} from "./codex-routing";
import { t } from "@/lib/i18n";

/** Thin client for the AI proxy routes, shared by the editor skills. */

export type AiSkillResponse =
  | { text: string; replacesSelection: boolean; skill: string; decision?:CodexDecision }
  | { error: string; notConfigured?: boolean };

/**
 * Optional per-request knobs of a built-in skill. The route validates every
 * value again (`src/lib/validation.ts`, `aiSkillRequestSchema`); the client
 * only forwards the ones the caller set.
 */
export type AiSkillRunOptions = {
  /** Translate target — one of the five shipped locale codes (R25.19). */
  targetLocale?: string;
  tone?: string;
  style?: string;
  audience?: string;
  maxWords?: number;
};

type Preview = (text: string) => void;
type ModelPreview=(decision:CodexDecision)=>void;
type AiPayload = {
  decision?:CodexDecision;
  error?: string;
  code?: string;
  text?: string;
  skill?: string;
  replacesSelection?: boolean;
};

function aiHeaders(preview?: Preview) {
  return { "content-type": "application/json", ...(preview ? { accept: "application/x-ndjson" } : {}) };
}

export async function readResult(response: Response, locale: string, preview?: Preview, onModel?: ModelPreview): Promise<AiPayload> {
  const failure = t(locale, "aiRequestFailed");
  if (!response.ok || !preview || !response.headers?.get("content-type")?.startsWith("application/x-ndjson")) {
    const data = await response.json().catch(() => null) as AiPayload | null;
    if (response.ok) {const decision=parseDecision(data?.decision);if(decision)onModel?.(decision);return data ?? { error: failure }}
    return { ...data, error: data?.error || failure + " (" + response.status + ")" };
  }
  if (!response.body) return { error: failure };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let draft = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() + "\n" : decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const record = JSON.parse(line) as AiPayload & { delta?: string; reset?: boolean };
        if(record.decision){
          const confirmed=parseDecision(record.decision);
          if(confirmed)onModel?.(confirmed);
          if(!("text" in record)&&!("error" in record)&&!("delta" in record))continue;
        }
        if (typeof record.delta === "string") {
          draft = (record.reset ? "" : draft) + record.delta;
          preview(draft);
        } else if (typeof record.text === "string" || typeof record.error === "string") {
          return record;
        } else return { error: failure };
      }
      // A truncated draft can be copied, but never present it as complete.
      if (done) return { error: failure };
    }
  } catch {
    return { error: failure };
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function runAiText(
  prompt: string,
  locale: string = "en",
  draft?: { workspaceId: string; context: string; signal: AbortSignal; onPreview?: Preview; onModel?:ModelPreview },
): Promise<{ text?: string; error?: string; notConfigured?: boolean;decision?:CodexDecision }> {
  try {
    const response = await fetch("/api/ai", {
      method: "POST",
      headers: aiHeaders(draft?.onPreview),
      body: JSON.stringify(draft ? {
        prompt, workspaceId: draft.workspaceId, context: draft.context, groundInWorkspace: false,
      } : { prompt }),
      ...(draft ? { signal: draft.signal } : {}),
    });
    const data = await readResult(response, locale, draft?.onPreview,draft?.onModel);
    if (data.error) {
      return {
        ...(data.code === "not_configured" ? { notConfigured: true } : {}),
        error: data.error,
      };
    }
    return { text: data.text ?? "",...(data.decision?{decision:data.decision}:{}) };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : t(locale, "aiRequestFailed"),
    };
  }
}

/** Run one of the editor's AI skills — prompts are resolved server-side. */
export async function runAiSkill(
  skillId: string,
  text: string,
  workspaceId?: string,
  options: AiSkillRunOptions = {},
  locale: string = "en",
  signal?: AbortSignal,
  onPreview?: Preview,
  onModel?:ModelPreview,
): Promise<AiSkillResponse> {
  try {
    const response = await fetch("/api/ai/skills", {
      method: "POST",
      headers: aiHeaders(onPreview),
      body: JSON.stringify({ skillId, text, workspaceId, ...options }),
      ...(signal ? { signal } : {}),
    });
    const data = await readResult(response, locale, onPreview,onModel);
    if (data.error) {
      return {
        ...(data.code === "not_configured" ? { notConfigured: true } : {}),
        error: data.error,
      };
    }
    return {
      text: data.text ?? "",
      replacesSelection: Boolean(data.replacesSelection),
      skill: data.skill ?? skillId,
      ...(data.decision?{decision:data.decision}:{}),
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : t(locale, "aiRequestFailed"),
    };
  }
}
