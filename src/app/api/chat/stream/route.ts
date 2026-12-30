import { localMode, localRequest } from "@/lib/local-mode";
import { agentSources } from "@/lib/agent-sources";
import { chatPageIds } from "@/lib/chat-mentions";
import { clampContextBudget } from "@/lib/conversation-history";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { canEditContent, getWorkspaceAccess } from "@/lib/permissions";
import { rateLimit } from "@/lib/api-guard";
import {
  bodyReadError,
  MAX_JSON_BODY_BYTES,
  readJsonBody,
} from "@/lib/body-limit";
import { prisma } from "@/lib/db";
import {
  AI_BUDGET_EXCEEDED,
  aiBudgetGuard,
  chatCompleteStream,
  providerAttribution,
  providerClass,
  resolveAiConfig,
  type AiCallUsage,
} from "@/lib/ai-provider";
import { conversationSessionId } from "@/lib/ai-session";
import { buildChatRequest } from "@/lib/chat-runtime";
import {chatHint,routedConfig} from "@/server/codex/routing";
import {decodeChoice} from "@/lib/codex-routing";
import { effectiveChatModel } from "@/lib/chat-model";
import { linkifyReferences } from "@/lib/chat-context";
import {
  planChatAction,
  proposalBody,
  proposalLabel,
  type ChatActionProposal,
} from "@/lib/chat-actions";
import { executeChatActionAction } from "@/server/actions/chat";

export const runtime = "nodejs";

// Compile the desktop dev route without a prompt, model or data access.
export async function HEAD(request: Request) {
  if (process.env.NODE_ENV !== "development" || !localMode() || !localRequest(request.headers))
    return new Response(null, { status: 404 });
  await import("@/server/agent/response");
  return new Response(null, { status: 204 });
}

const STREAM_HEADERS = {
  "content-type": "text/plain; charset=utf-8",
  "cache-control": "no-store",
  "x-accel-buffering": "no",
} as const;

/** A one-shot response that streams a fixed, deterministic string. */
function textStream(body: string): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(body));
      controller.close();
    },
  });
  return new Response(stream, { headers: STREAM_HEADERS });
}

/**
 * POST /api/chat/stream — the same grounded answer as `postChatMessageAction`,
 * but streamed token by token.
 *
 * The user message is persisted before the stream starts, and the assistant
 * message when it ends, so the database stays the source of truth and a dropped
 * connection leaves no half-written row.
 *
 * Body: `{ threadId, body }`
 *
 * With a text-only provider, the chat action layer runs before the model. An explicit "create / update /
 * move / delete / archive a ticket" or "create a note" request never reaches the
 * model: it becomes a deterministic proposal the UI renders as a confirm
 * button. Body `{ threadId, confirm, proposalMessageId }` applies a confirmed
 * proposal through the real server actions (the only path that changes data):
 * the confirmation is bound to the proposal `proposalMessageId` names, and the
 * stored proposal is what gets applied.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  const limited = rateLimit(request, "chat-stream", 20, 60_000, { userId: user?.id });
  if (limited) return limited;
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let payload: {
    threadId?: string;
    body?: string;
    confirm?: ChatActionProposal;
    proposalMessageId?: string | null;
    /** The page open in the UI, so "this page" has a referent. Untrusted: it is
     *  resolved scoped to the thread's workspace, so a foreign id resolves to
     *  nothing rather than leaking a title. */
    pageId?: string | null;
    sources?: unknown;
    sourcePageIds?: unknown;
    selectionOnly?:boolean;
    meetingBlockId?:unknown;
    skillPageId?:unknown;
    attachments?: unknown;
    selection?: unknown;
    databaseView?: unknown;
    readOnly?: boolean;
    suggestEdits?: boolean;
    /** The model chosen for this conversation. Untrusted: only the model *id* is
     *  honoured — provider, endpoint and key stay the resolved workspace ones —
     *  so a crafted body cannot aim the call at another host. */
    model?: string | null;
    contextBudget?: number;
    executionTarget?: unknown;
  };
  try {
    payload = await readJsonBody<typeof payload>(request, MAX_JSON_BODY_BYTES);
  } catch (error) {
    return bodyReadError(error, "Invalid JSON body");
  }

  if (payload.executionTarget !== undefined && payload.executionTarget !== "local" && payload.executionTarget !== "cloud")
    return Response.json({ error: "Unknown execution target." }, { status: 400 });
  const cloud = payload.executionTarget === "cloud";
  if (cloud && (payload.confirm || !localMode() ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
      ![null,"same-origin"].includes(request.headers.get("sec-fetch-site"))))
    return Response.json({ error: "Cloud Agent requires the local owner chat." }, { status: 403 });

  // --- Confirmation: apply a previously proposed action ---------------------
  // A confirmation names the proposal turn it confirms; the server applies the
  // proposal that turn stored, so a confirmation that names nothing is refused
  // (B17).
  if (payload.confirm && payload.threadId) {
    const proposalMessageId =
      typeof payload.proposalMessageId === "string" ? payload.proposalMessageId.trim() : "";
    if (!proposalMessageId) {
      return NextResponse.json(
        { error: "That confirmation must name the proposal it applies." },
        { status: 400 },
      );
    }
    const result = await executeChatActionAction({
      threadId: payload.threadId,
      action: payload.confirm,
      proposalMessageId,
    });
    if ("error" in result) return NextResponse.json(result, { status: 400 });
    return NextResponse.json(result);
  }

  const message = typeof payload.body === "string" ? payload.body.trim() : "";
  if (message.length > 4000) {
    return NextResponse.json({ error: "That message is too long." }, { status: 400 });
  }
  if (!message) return NextResponse.json({ error: "Write something first." }, { status: 400 });

  const thread = await prisma.chatThread.findUnique({
    where: { id: typeof payload.threadId === "string" ? payload.threadId : "", ...(localMode() ? { createdById: user.id } : {}) },
    select: { id: true, workspaceId: true, pageId: true, agentId:true,execution:{select:{state:true}},title: true, _count: { select: { messages: true } } },
  });
  if (!thread) return NextResponse.json({ error: "Discussion not found." }, { status: 404 });

  const access = await getWorkspaceAccess(user.id, thread.workspaceId);
  if (!access || !canEditContent(access.role)) {
    return NextResponse.json({ error: "You do not have permission to post here." }, { status: 403 });
  }

  if(thread.execution&&["running","stopping"].includes(thread.execution.state))
    return NextResponse.json({error:"Wait for this task to finish before replying."},{status:409});
  const sources=agentSources(payload.sources);
  if(payload.sources!==undefined && !sources){
    return NextResponse.json({error:"Invalid chat sources."},{status:400});
  }
  const activePageId=typeof payload.pageId==="string"?payload.pageId.slice(0,64):null;
  const meetingBlockId=payload.meetingBlockId;
  if(meetingBlockId!==undefined&&(
    typeof meetingBlockId!=="string"||!meetingBlockId||meetingBlockId.length>512||
    !activePageId||!sources?.followPage||payload.selection!=null||payload.selectionOnly===true||
    payload.databaseView!=null||payload.skillPageId!=null||payload.confirm!=null)){
    return NextResponse.json({error:"Choose the meeting again."},{status:400});
  }
  // Only acknowledge an accepted question. Rejections leave the composer
  // draft intact without a second copy in the conversation.
  const persistQuestion = async (
    selectedPages?: { id: string; title: string; icon: string | null }[],
    attachments?: { name: string; size: number }[],
    skill?:{pageId:string;title:string},
  ) => {
    await prisma.chatMessage.create({
      data: {
        threadId: thread.id, userId: user.id, role: "user", body: message,
        ...(selectedPages?.length || attachments?.length || sources || skill || cloud ? { meta: {
          ...(cloud ? { executionTarget: "cloud" } : {}),
          ...(skill?{skill}:{}),
          ...(meetingBlockId?{meetingBlockId}:{}),
          ...(sources ? { sources, activePageId:sources.followPage?activePageId:null,
            ...(sources.followPage&&payload.selection ? {hadSelection:true}:{}),
            ...(sources.followPage&&payload.databaseView ? {hadView:true}:{}) } : {}),
          ...(selectedPages?.length ? { selectedPages } : {}),
          ...(attachments?.length ? { attachments } : {}),
        } } : {}),
      },
    });
    // Replying to an old chat should keep it inside the recent-thread window.
    const conversationTitle = skill?.title && payload.selectionOnly === true
      ? skill.title + " · " + message : message;
    const nameThread = thread._count.messages === 0 && (!thread.title.trim() || thread.title === "New discussion");
    await prisma.chatThread.update({
      where: { id: thread.id },
      data: {
        updatedAt: new Date(),
        ...(nameThread ? { title: conversationTitle.replace(/\s+/g, " ").slice(0, 60) } : {}),
      },
    });
  };

  // --- Chat actions: deterministic, no model, no blind execution ------------
  const desktop = localMode() ? await resolveAiConfig(thread.workspaceId) : undefined;
  if (cloud && desktop?.provider !== "codex")
    return Response.json({ error: "Enable Codex for this workspace to use Cloud Agent." }, { status: 403 });
  if((thread.agentId||sources || payload.skillPageId!==undefined || payload.selectionOnly===true) && desktop?.provider !== "codex"){
    return NextResponse.json({error:"Reconnect local Codex to use these sources."},{status:403});
  }
  if (payload.attachments !== undefined && desktop?.provider !== "codex") {
    return NextResponse.json({ error: "Use local Codex to work with attachments." }, { status: 403 });
  }
  // A Codex workspace has direct, journalled edits. The legacy confirmation
  // parser is still available to profiles without workspace tools.
  const plan = desktop?.provider === "codex" ? null : await planChatAction(thread.workspaceId, message);
  if (plan) {
    await persistQuestion();
    const body = plan.status === "clarify" ? plan.message : proposalBody(plan.proposal);
    const meta =
      plan.status === "clarify"
        ? { activity: ["Asked a clarifying question"], clarification: true }
        : {
            proposal: plan.proposal,
            activity: [`Prepared: ${proposalLabel(plan.proposal.kind)}`],
            intents: [],
          };
    await prisma.chatMessage
      .create({
        data: { threadId: thread.id, userId: null, role: "assistant", body, meta },
      })
      .catch(() => undefined);
    return textStream(body);
  }

  // --- Otherwise answer from the workspace with the configured model --------
  const config = desktop === undefined ? await resolveAiConfig(thread.workspaceId) : desktop;
  if (!config) {
    return NextResponse.json({ error: "AI is not configured for this workspace." }, { status: 503 });
  }

  // The conversation's model, when one was chosen. Only the model *id* can
  // come from the request: provider, endpoint and key stay the ones resolved
  // for this workspace, so a crafted body cannot aim the call at another host.
  // The session is the discussion's own id — the provider can cache and route
  // per conversation (OpenCode Go asks for exactly this).
  const requestConfig = {
    ...config,
    model: effectiveChatModel(config.model, payload.model),
    sessionId: conversationSessionId(thread.id),
  };

  if (config.provider === "codex") {
    if(payload.model!=null&&!decodeChoice(payload.model))return Response.json({error:"Unsupported model or effort."},{status:400});
    const assigned=thread.agentId?await (await import("@/server/agent/custom")).getCustomAgent(
      {workspaceId:thread.workspaceId,userId:user.id},thread.agentId,thread.id):null;
    if(thread.agentId&&!assigned)return Response.json({error:"Agent unavailable."},{status:409});
    const routed=routedConfig({...config,sessionId:requestConfig.sessionId, ...(cloud ? {executionTarget:"cloud"} : {})},chatHint({
      question:message,meetingBlockId,skillPageId:payload.skillPageId,selection:payload.selection,sourcePageIds:chatPageIds(payload.sourcePageIds),
      attachments:payload.attachments,databaseView:payload.databaseView,readOnly:payload.readOnly===true,
    }),payload.model??assigned?.model);
    const { agentResponse } = await import("@/server/agent/response");
    return agentResponse(request, {
      workspaceId: thread.workspaceId, threadId: thread.id, userId: user.id,
      model: routed.model, config: routed, question: message,assigned,
      pageId:thread.pageId, activePageId, meetingBlockId, sources:sources??undefined,
      skillPageId:payload.skillPageId,selectionOnly:payload.selectionOnly===true,
      attachments: payload.attachments,
      selection: payload.selection,
      databaseView: payload.databaseView,
      sourcePageIds: chatPageIds(payload.sourcePageIds), readOnly: payload.readOnly === true,
      suggestEdits:payload.suggestEdits===true,
      history: clampContextBudget(payload.contextBudget),
    }, persistQuestion);
  }

  const chatRequest = await buildChatRequest({
    workspaceId: thread.workspaceId,
    pageId: thread.pageId,
    activePageId: typeof payload.pageId === "string" ? payload.pageId.slice(0, 64) : null,
    question: message,
    sourcePageIds: chatPageIds(payload.sourcePageIds),
    conversation: { id: thread.id, maxTokens: clampContextBudget(payload.contextBudget) },
  });

  if (
    !(
      await aiBudgetGuard(requestConfig, {
        system: chatRequest.system,
        context: chatRequest.context,
        user: chatRequest.user,
      })
    ).allowed
  ) {
    return NextResponse.json(
      { error: AI_BUDGET_EXCEEDED, code: "AI_BUDGET_EXCEEDED" },
      { status: 503 },
    );
  }

  await persistQuestion(chatRequest.intel.selectedPages);
  const encoder = new TextEncoder();
  let capturedUsage: AiCallUsage | null = null;
  const stopped = new AbortController();
  const signal = AbortSignal.any([request.signal, stopped.signal]);
  const stream = new ReadableStream<Uint8Array>({
    cancel() { stopped.abort(); },
    async start(controller) {
      let answer = "";
      try {
        for await (const delta of chatCompleteStream(
          {
            system: chatRequest.system,
            context: chatRequest.context,
            user: chatRequest.user,
            temperature: 0.3,
          },
          requestConfig,
          {
            surface: "chat-stream",
            signal,
            userId: user.id,
            onUsage: (usage) => {
              capturedUsage = usage;
            },
          },
        )) {
          if (signal.aborted) break;
          answer += delta;
          controller.enqueue(encoder.encode(delta));
        }
      } catch (error) {
        // The failure travels in-band *and* into the persisted assistant
        // message, so both carry a class, never provider or runtime text: the
        // runtime's transport message can carry the request header, and the
        // header carries the workspace's key.
        if (!signal.aborted) {
          const detail = providerClass(error, providerAttribution(requestConfig));
          controller.enqueue(encoder.encode(`\n\n[stream-error] ${detail}`));
          answer = answer || `I could not answer that: ${detail}`;
        }
      }

      const body = linkifyReferences(answer.trim(), chatRequest.intel.references);
      const usage = capturedUsage as AiCallUsage | null;
      if (body) {
        await prisma.chatMessage
          .create({
            data: {
              threadId: thread.id,
              userId: null,
              role: "assistant",
              body,
              meta: {
                activity: chatRequest.intel.activity,
                intents: chatRequest.intel.intents,
                references: chatRequest.intel.references,
                model: requestConfig.model,
                provider: config.source,
                ...(signal.aborted ? { interrupted: true } : {}),
                ...(usage
                  ? {
                      usage: {
                        inputTokens: usage.inputTokens,
                        outputTokens: usage.outputTokens,
                        estimated: usage.estimated,
                      },
                    }
                  : {}),
              },
            },
          })
          .catch(() => undefined);
      }
      if (!stopped.signal.aborted) controller.close();
    },
  });

  return new Response(stream, { headers: STREAM_HEADERS });
}
