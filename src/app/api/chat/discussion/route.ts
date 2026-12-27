import { Prisma } from "@prisma/client";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/api-guard";
import { bodyReadError, readJsonBody } from "@/lib/body-limit";
import { prisma } from "@/lib/db";
import { resolveAiConfig } from "@/lib/ai-provider";
import { conversationSessionId } from "@/lib/ai-session";
import { ALL_SOURCES } from "@/lib/agent-sources";
import type { AgentStreamEvent } from "@/lib/agent-changes";
import { codexOwner } from "@/server/codex/access";
import { routedConfig, chatHint } from "@/server/codex/routing";
import { ToolError } from "@/server/agent/common";
import { runDiscussionTurn } from "@/server/agent/response";
import { claim, finish, recoverDiscussion } from "@/server/discussions/jobs";

export const runtime = "nodejs";
const input = z
  .object({
    workspaceId: z.string().min(1).max(96),
    commentId: z.string().min(1).max(96),
    id: z.string().uuid(),
    action: z.enum(["run", "stop", "retry", "recover"]),
  })
  .strict();
const fail = (error: string, status = 400) =>
  Response.json(
    { error },
    { status, headers: { "cache-control": "no-store" } },
  );
type Live = {
  owner: string;
  workspaceId: string;
  commentId: string;
  controller: AbortController;
};
const server = globalThis as typeof globalThis & {
  latentDiscussionJobs?: Map<string, Live>;
};
const running = (server.latentDiscussionJobs ??= new Map<string, Live>());

/** Start exactly the owner's stored request, never arbitrary text arriving
 * in a postMessage, a pasted page, a foreign comment or this HTTP request. */
export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (
    (site && site !== "same-origin") ||
    request.headers.get("x-latent-discussion") !== "1" ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return fail("Unauthorized", 403);
  const user = await getCurrentUser();
  if (!user) return fail("Unauthorized", 401);
  const limited = rateLimit(request, "discussion-agent", 30, 60_000, {
    userId: user.id,
  });
  if (limited) return limited;
  let payload;
  try {
    payload = input.safeParse(await readJsonBody(request, 2048));
  } catch (error) {
    return bodyReadError(error);
  }
  if (!payload.success) return fail("Invalid discussion.");
  const { workspaceId, commentId, id, action } = payload.data;
  if (!(await codexOwner(workspaceId, user.id)))
    return fail("Only the local workspace owner can ask Codex.", 403);
  const live = running.get(id);
  if (action === "stop") {
    if (
      !live ||
      live.owner !== user.id ||
      live.workspaceId !== workspaceId ||
      live.commentId !== commentId
    )
      return fail("The task has already ended.", 409);
    live.controller.abort();
    return Response.json({ ok: true });
  }
  if (live) return fail("The request is already running.", 409);
  if (action === "recover") {
    try {
      const state = await prisma.$transaction(
        (tx) =>
          recoverDiscussion(
            tx,
            { workspaceId, userId: user.id },
            { commentId, id },
          ),
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      return Response.json(state, { headers: { "cache-control": "no-store" } });
    } catch (error) {
      return fail(
        error instanceof ToolError
          ? error.message
          : "Check the work log before retrying.",
        409,
      );
    }
  }
  const config = await resolveAiConfig(workspaceId);
  if (config?.provider !== "codex")
    return fail("Reconnect local Codex to continue.", 403);
  let job: Awaited<ReturnType<typeof claim>>;
  try {
    job = await prisma.$transaction(
      (tx) =>
        claim(
          tx,
          { workspaceId, userId: user.id },
          { commentId, id, retry: action === "retry" },
        ),
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    return fail(
      error instanceof ToolError
        ? error.message
        : "The discussion changed. Check it before retrying.",
      409,
    );
  }
  const controller = new AbortController();
  running.set(id, { owner: user.id, workspaceId, commentId, controller });
  const encoder = new TextEncoder();
  let detached = false;
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      detached = true;
    },
    async start(sink) {
      let error: string | undefined;
      const publish = (event: AgentStreamEvent) => {
        if (event.type === "error") error = event.error;
        if (detached) return;
        try {
          sink.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          detached = true;
        }
      };
      let ok = false;
      try {
        const {
          threadId,
          question,
          selection,
          pageId,
          sourcePageIds,
          discussion,
          readOnly,
          active,
        } = job;
        const assigned=active.agentId?await (await import("@/server/agent/custom")).getCustomAgent(
           {workspaceId,userId:user.id},active.agentId,threadId):null;
        if(active.agentId&&!assigned)throw new ToolError("Agent unavailable.");
        const routed = routedConfig(
          { ...config, sessionId: conversationSessionId(threadId) },
          {
            ...chatHint({ question, selection, sourcePageIds, readOnly }),
            task: "discussion",
          },assigned?.model,
        );
        ok = await runDiscussionTurn(
          {
            workspaceId,
            userId: user.id,
            threadId,
            question,
            config: routed,
            model: routed.model,
            pageId,
            activePageId: pageId,
            sourcePageIds,
            selection,
            discussion,
            readOnly,
            skillPageId: active.skillPageId,assigned,
            history: 0,
            sources: ALL_SOURCES,
          },
          controller.signal,
          publish,
        );
      } catch (e) {
        if (!controller.signal.aborted)
          publish({
            type: "error",
            error:
              e instanceof ToolError
                ? e.message
                : "The agent could not finish the request.",
          });
      } finally {
        try {
          const posted = await prisma.$transaction((tx) =>
            finish(tx, job, ok, controller.signal.aborted, error),
          );
          if (!posted && !controller.signal.aborted && !error)
            publish({
              type: "error",
              error: "No reply was saved. Check the discussion.",
            });
        } catch {
          publish({
            type: "error",
            error: "Open the work log to check any changes before retrying.",
          });
        } finally {
          running.delete(id);
          publish({ type: "end" });
          if (!detached) sink.close();
        }
      }
    },
  });
  return new Response(stream, {
    headers: {
      "x-latent-thread": job.threadId,
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}
