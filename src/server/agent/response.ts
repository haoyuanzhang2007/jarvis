import { reviewRoute } from "../codex/review";
import { prisma } from "@/lib/db";
import {
  AI_BUDGET_EXCEEDED,
  aiBudgetGuard,
  chatCompleteStream,
  providerAttribution,
  providerClass,
  type AiCallUsage,
  type AiRuntimeConfig,
} from "@/lib/ai-provider";
import { observeStage, updateSteps, type AgentStep, type LocalFeedback } from "@/lib/agent-progress";
import type { AgentStreamEvent } from "@/lib/agent-changes";
import { linkifyReferences, type ChatReference } from "@/lib/chat-context";
import { json, ToolError, asObject, type AgentRun } from "./common";
import { prepareAgent } from "./runtime";
import { consumeSelection } from "./local-documents";

type ChatInput = Parameters<typeof prepareAgent>[0] & {
  question: string;
  config: AiRuntimeConfig;
};

type Prepared = Awaited<ReturnType<typeof prepareAgent>>;

/** An undo from another window can land between the last tool call
 * and the final answer. Only update a receipt if its state is still current.
 * Never rebuild the saved change list from an older in-memory copy. */
export async function finishReceipt(
  run: AgentRun,
  body: string,
  meta: unknown,
) {
  const where = {
    id: run.messageId,
    threadId: run.threadId,
    userId: null,
    role: "assistant",
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await prisma.chatMessage.findFirst({
      where,
      select: { meta: true },
    });
    const changes = asObject(current?.meta).changes;
    if (!current?.meta || !Array.isArray(changes)) return false;
    const updated = await prisma.chatMessage.updateMany({
      where: { ...where, meta: { equals: json(current.meta) } },
      data: { body, meta: json({ ...asObject(meta), changes }) },
    });
    if (updated.count) return true;
  }
  return false;
}

function progressLog() {
  let steps: AgentStep[] = [];
  let feedback: LocalFeedback | undefined;
  const started = Date.now();
  return {
    received(event: AgentStreamEvent) {
      if (event.type === "stage") feedback = observeStage(feedback, event.stage);
      if (event.type === "activity" || event.type === "progress")
        steps = updateSteps(steps, event);
    },
    saved() {
      const activity = steps.flatMap((s) =>
        s.kind === "tool" && s.state === "done" ? [s.name] : [],
      );
      return {
        steps,
        ...(feedback ? { localFeedback: feedback } : {}),
        elapsedMs: Math.max(0, Date.now() - started),
        activity: [...new Set(activity)],
      };
    },
  };
}

async function generate(
  input: ChatInput,
  agent: Prepared,
  signal: AbortSignal,
  emit: (event: AgentStreamEvent) => void,
  log: ReturnType<typeof progressLog>,
) {
  const { threadId, question, userId } = input;
  const cloud = input.config.executionTarget === "cloud";
  const connection = (text: string) => emit({ type: "progress", event: {
    kind: "update", id: "jarvis-cloud", text, replace: true,
  } });
  const zh = /[一-鿿]/u.test(question);
  if (cloud) {
    agent.run.executionTarget = "cloud";
    connection(zh ? "正在连接云 Agent…" : "Connecting to Cloud Agent…");
  }
  const config = await reviewRoute(
    input.config,
    question,
    userId,
    signal,
    (reviewer) => emit({ type: "review", reviewer }),
  );
  if (signal.aborted) return false;
  const model = config.model;
  const partIds = new Map<string, string>();
  agent.run.model = model;
  const { run, tools, system, context, references } = agent;
  let answer = "";
  let capturedUsage: AiCallUsage | undefined;
  let failure = "";
  try {
    for await (const delta of chatCompleteStream(
      { system, context, user: question },
      config,
      {
        surface: "chat-stream",
        signal,
        userId,
        tools,
        onAccepted(decision) {
          if (cloud) connection(zh ? "云 Agent 已接收任务" : "Cloud Agent accepted the request");
          run.decision = decision;
          emit({ type: "model", decision, messageId:run.messageId });
        },
        continuity: agent.continuity,
        onStage(stage) { emit({ type: "stage", stage }); },
        onProgress(event) {
          // The timeline needs stable keys, not provider item identifiers.
          const key = event.kind + "/" + event.id;
          const id = partIds.get(key) ?? "part-" + partIds.size;
          partIds.set(key, id);
          emit({ type: "progress", event: {
            kind: event.kind, id, text: event.text, ...(event.replace ? { replace: true } : {}),
          } });
        },
        onUsage: (usage) => {
          capturedUsage = usage;
        },
      },
    )) {
      if (signal.aborted) break;
      answer += delta;
      emit({ type: "text", delta });
    }
  } catch (error) {
    if (!signal.aborted) {
      if (cloud && !run.decision) connection(zh ? "云 Agent 未能启动" : "Cloud Agent could not start");
      failure = providerClass(error, providerAttribution(config));
      emit({ type: "error", error: failure });
    }
  }
  const body =
    linkifyReferences(answer.trim(), references) ||
    failure ||
    (run.changes.length ? "Changes saved." :
      run.suggestions?.length && !signal.aborted ? (/[一-龥]/u.test(question)?"修改建议已准备好。":"Edits ready for review.") : "");
  if (!body) return false;
  const meta = json({
    ...(run.decision
      ? { model, decision: run.decision }
      : config.decision
        ? { requestedModel: model }
        : { model }),
    provider: "codex",
    ...(cloud ? { executionTarget: "cloud" } : {}),
    ...(input.discussion?{discussionComplete:!signal.aborted&&!failure}:{}),
    ...log.saved(),
    ...(run.web?.results.length ? { webSources: run.web.results } : {}),
    references,
    intents: [],
    ...(run.changes.length ? { changes: run.changes } : {}),
    ...(run.suggestions?.length && !failure && !signal.aborted
      ? { suggestions:run.suggestions, assistantName:run.assistantName } : {}),
    ...(run.reads?.length ? { reads: run.reads } : {}),
    ...(signal.aborted || failure ? { interrupted: true } : {}),
    ...(capturedUsage ? { usage: capturedUsage } : {}),
    ...(input.readOnly ? { readOnly: true } : {}),
  });
  if (run.changes.length) {
    // The first successful write has already reserved this message and
    // persisted the details required for Undo, even if the final stream fails.
    if (!(await finishReceipt(run, body, meta))) return false;
  } else {
    await prisma.chatMessage.create({
      data: {
        id: run.messageId,
        threadId,
        body,
        meta,
        userId: null,
        role: "assistant",
      },
    });
  }
  return !failure;
}

/** Non-streaming callers use the same account and scoped retrieval. Regenerate
 * is read-only and can never replay a write from a previous question. */
export async function agentAnswer(input: ChatInput) {
  const log = progressLog();
  const agent = await prepareAgent(input, log.received);
  return generate(
    input,
    agent,
    new AbortController().signal,
    log.received,
    log,
  );
}

export async function agentResponse(
  request: Request,
  input: ChatInput,
  persistQuestion: (
    selected?: ChatReference[],
    files?: { name: string; size: number }[],
    skill?: Prepared["skill"],
  ) => Promise<void>,
) {
  const stop = new AbortController();
  const signal = AbortSignal.any([request.signal, stop.signal]);
  const structured = request.headers
    .get("accept")
    ?.includes("application/x-ndjson");
  const encoder = new TextEncoder();
  const log = progressLog();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const emit = (event: AgentStreamEvent) => {
    if (signal.aborted || !controller) return;
    log.received(event);
    const frame = structured
      ? JSON.stringify(event) + "\n"
      : event.type === "text"
        ? event.delta
        : event.type === "error"
          ? "\n\n[stream-error] " + event.error
          : "";
    if (frame) controller.enqueue(encoder.encode(frame));
  };
  let agent: Prepared;
  try {
    agent = await prepareAgent({ ...input, continuousChat: input.config.executionTarget !== "cloud" }, emit);
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof ToolError
            ? error.message
            : "Cannot open this workspace.",
      },
      { status: 403 },
    );
  }
  const prompt = {
    system: agent.system,
    context: agent.context,
    user: input.question,
  };
  if (!(await aiBudgetGuard(input.config, prompt)).allowed) {
    return Response.json(
      { error: AI_BUDGET_EXCEEDED, code: "AI_BUDGET_EXCEEDED" },
      { status: 503 },
    );
  }
  if (signal.aborted) return new Response(null, { status: 499 });
  try {
    await consumeSelection(agent.run.files);
  } catch {
    return Response.json(
      { error: "Attach the local file again to continue." },
      { status: 409 },
    );
  }
  await persistQuestion(
    agent.selectedPages,
    agent.run.files.map(({ name, size }) => ({ name, size })),
    agent.skill,
  );
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      stop.abort();
    },
    async start(sink) {
      controller = sink;
      try {
        await generate(input, agent, signal, emit, log);
      } catch {
        emit({
          type: "error",
          error:
            "Could not save the final reply. Reload to check the changes that were saved.",
        });
      } finally {
        if (!stop.signal.aborted) {
          emit({ type: "end" });
          sink.close();
        }
        controller = undefined;
      }
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": structured
        ? "application/x-ndjson; charset=utf-8"
        : "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}

/** An explicitly submitted discussion belongs to the document, so switching
 * pages must not abort it. The caller owns cancellation, the work log and
 * the final in-thread reply. All tools and receipts use the existing agent. */
export async function runDiscussionTurn(
  input:ChatInput,signal:AbortSignal,publish:(event:AgentStreamEvent)=>void,
){
  const discussion=input.discussion;
  if(!discussion)throw new ToolError("Missing discussion.");
  const log=progressLog();
  const emit=(event:AgentStreamEvent)=>{log.received(event);publish(event)};
  const agent=await prepareAgent(input,emit);
  const {allowed}=await aiBudgetGuard(input.config,{system:agent.system,context:agent.context,user:input.question});
  if(!allowed)throw new ToolError(AI_BUDGET_EXCEEDED);
  signal.throwIfAborted();
  await prisma.chatThread.update({
    where:{id:input.threadId,workspaceId:input.workspaceId,createdById:input.userId},
    data:{
      updatedAt:new Date(),
      messages:{create:{
        role:"user",userId:input.userId,body:input.question,
        meta:json({discussion:{pageId:input.activePageId,rootId:discussion.rootId,commentId:discussion.questionId},
          selectedPages:agent.selectedPages,sources:input.sources,activePageId:input.activePageId,
          ...(input.selection?{hadSelection:true}:{}),...(agent.skill?{skill:agent.skill}:{})}),
      }},
    },
  });
  return generate(input,agent,signal,emit,log);
}

/** A configured trigger runs through the normal path, including routing,
 * budget, scope, public progress, durable change receipts and Undo. */
export async function runTriggeredTurn(input:ChatInput,signal:AbortSignal,publish:(event:AgentStreamEvent)=>void){
 const execution=input.execution;
 if(!execution||execution.threadId!==input.threadId||!input.assigned||
    execution.agentId!==input.assigned.id||execution.version!==input.assigned.version||
    input.question!==execution.instruction)throw new ToolError("This trigger changed.");
 signal.throwIfAborted();
 const log=progressLog();
 const emit=(event:AgentStreamEvent)=>{log.received(event);publish(event)};
 const agent=await prepareAgent(input,emit);
 const {allowed}=await aiBudgetGuard(input.config,{system:agent.system,context:agent.context,user:input.question});
 if(!allowed)throw new ToolError(AI_BUDGET_EXCEEDED);
 signal.throwIfAborted();
 await prisma.chatThread.update({
  where:{id:input.threadId,workspaceId:input.workspaceId,createdById:input.userId,agentId:execution.agentId,
    execution:{is:{id:execution.id,state:"running"}}},
  data:{updatedAt:new Date(),messages:{create:{
    userId:input.userId,role:"user",body:input.question,
    meta:json({trigger:{kind:execution.event.kind,executionId:execution.id},selectedPages:agent.selectedPages,
      ...(execution.event.kind==="comment"?{discussion:{pageId:execution.event.pageId,
        rootId:execution.event.discussionId,commentId:execution.event.commentId}}:{}),
      activePageId:input.activePageId,meetingBlockId:input.meetingBlockId,sources:input.sources})
  }}}
 });
 return generate(input,agent,signal,emit,log);
}
