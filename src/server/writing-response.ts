import { NextResponse } from "next/server";
import {
  chatComplete, chatCompleteStream, providerAttribution, providerClass,
  type AiCallUsage, type AiRuntimeConfig, type ChatResult,
} from "@/lib/ai-provider";
import { redactSecrets } from "@/lib/error-reporting";

type Complete = typeof chatComplete;
type Run = (complete: Complete, signal: AbortSignal) => Promise<ChatResult>;
type Skill = { skill: string; replacesSelection: boolean };

function payload(result: ChatResult, skill?: Skill) {
  if (result.ok) {
    return { ...skill, text: result.text, ...(result.usage ? { usage: result.usage } : {}) };
  }
  const detail = redactSecrets(result.error);
  const error = typeof detail === "string" && detail !== "" ? detail : "AI request failed";
  return { error, ...(result.code ? { code: result.code } : {}) };
}

/**
 * Existing clients receive JSON. An editor can also preview the final call
 * as it is generated. The last record contains the cleaned, authoritative
 * result, so model-generated delimiters never act as control messages.
 */
export async function writingResponse(
  request: Request, config: AiRuntimeConfig, run: Run, skill?: Skill,
) {
  if (request.headers.get("accept") !== "application/x-ndjson") {
    const result = await run(chatComplete, request.signal);
    return NextResponse.json({...payload(result, skill),...(result.ok&&config.decision?{decision:config.decision}:{})}, { status: result.ok ? 200 : result.status });
  }
  const stopped = new AbortController();
  const signal = AbortSignal.any([request.signal, stopped.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    cancel() { stopped.abort(); },
    async start(controller) {
      const send = (record: object) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(record) + "\n"));
      };
      const complete: Complete = async (input, runtime, options) => {
        let usage: AiCallUsage | undefined;
        let text = "";
        signal.throwIfAborted();
        for await (const delta of chatCompleteStream(input, runtime, {
          ...options, signal,
          onAccepted(decision) { send({decision});options?.onAccepted?.(decision); },
          onUsage(value) {
            usage = value;
            options?.onUsage?.(value);
          },
        })) {
          signal.throwIfAborted();
          send({ delta, ...(text ? {} : { reset: true }) });
          text += delta;
        }
        signal.throwIfAborted();
        return { ok: true, text, usage };
      };
      try {
        signal.throwIfAborted();
        const result = await run(complete, signal);
        send({...payload(result, skill),...(result.ok&&config.decision?{decision:config.decision}:{})});
      } catch (error) {
        if (!signal.aborted) send({ error: providerClass(error, providerAttribution(config)) });
      } finally {
        if (!stopped.signal.aborted) controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
