import { localMode, localRequest } from "@/lib/local-mode";
import { NextResponse } from "next/server";
import { recordImport } from "@/server/import-history";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { canEditContent, getWorkspaceAccess } from "@/lib/permissions";
import { rateLimit } from "@/lib/api-guard";
import { readJsonBody, bodyReadError } from "@/lib/body-limit";
import { saveChatPages } from "@/server/chat-pages";
import {
  ImportProblem,
  MAX_CHAT_TRANSFER_BYTES,
  line,
  object,
  shareURL,
  validConversation,
  type ImportIssue,
} from "@/lib/chat-import/transcript";
import {
  localConversation,
  sharedConversation,
} from "@/server/queries/chat-import";

export const runtime = "nodejs";
const respond = (data: unknown, status = 200) =>
  NextResponse.json(data, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
const error = (issue: ImportIssue, status = 400) => respond({ issue }, status);

export async function POST(request: Request) {
  // A custom header and a same-origin JSON request are required even for
  // preview, because the desktop workspace can be signed in automatically.
  const site = request.headers.get("sec-fetch-site");
  if (
    (site && site !== "same-origin") ||
    request.headers.get("x-latent-import") !== "chat" ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return error("denied", 403);
  const user = await getCurrentUser();
  if (!user) return error("denied", 401);
  const limited = rateLimit(request, "chat-import", 24, 60_000, {
    userId: user.id,
  });
  if (limited) return limited;
  let payload;
  try {
    payload = object(await readJsonBody(request, MAX_CHAT_TRANSFER_BYTES));
  } catch (err) {
    return bodyReadError(err);
  }
  const workspaceId = line(payload.workspaceId);
  if (!workspaceId || workspaceId.length > 120) return error("format");
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access || !canEditContent(access.role)) return error("denied", 403);

  try {
    if (payload.action === "private") {
      // No private URL or chat data is needed to check local edit access.
      if (!localMode() || !localRequest(request.headers))
        return error("denied", 403);
      return respond({ authorized: true });
    }
    if (payload.action === "illustrations") {
      if (!localMode() || !localRequest(request.headers))
        return error("denied", 403);
      const pageId = line(payload.pageId);
      if (!pageId || pageId.length > 120) return error("format");
      const { importIllustrations } = await import("@/server/chat-media");
      const copies = await importIllustrations(
        { workspaceId, userId: user.id, role: access.role },
        pageId,
        payload.urls,
        AbortSignal.any([request.signal, AbortSignal.timeout(60000)]),
      );
      return respond({ copies });
    }
    if (payload.action === "media") {
      if (!localMode() || !localRequest(request.headers))
        return error("denied", 403);
      const url = shareURL(line(payload.url)),
        pageId = line(payload.pageId);
      if (!url || !pageId || pageId.length > 120) return error("format");
      const { prepareShareMedia } = await import("@/server/chat-media");
      const block = await prepareShareMedia(
        { workspaceId, userId: user.id, role: access.role },
        pageId,
        url,
        payload.zh === true,
        AbortSignal.any([request.signal, AbortSignal.timeout(100000)]),
      );
      return respond({ block });
    }
    if (payload.action === "share") {
      const url = line(payload.url);
      if (url.length > 2048) return error("private");
      // The native reader needs the same current user, workspace edit access
      // and request limits as the server reader. It accepts only a UUID.
      if (payload.reader === "mac") {
        const canonical = shareURL(url);
        return canonical
          ? respond({ id: canonical.slice(-36) })
          : error("private");
      }
      return respond({ conversation: await sharedConversation(url) });
    }
    if (payload.action === "thread") {
      const threadId = line(payload.threadId);
      if (!threadId || threadId.length > 128) return error("format");
      return respond({
        conversation: await localConversation(
          { userId: user.id, workspaceId },
          threadId,
        ),
      });
    }
    if (payload.action !== "save") return error("format");
    const chat = validConversation(payload.conversation);
    const page = await saveChatPages(
      { workspaceId, createdById: user.id },
      chat,
      {
        zh: payload.zh === true,
        renderExamples: payload.renderExamples === true,
        localWorkspace: payload.local === true ? workspaceId : undefined,
        choices: payload.local === true ? payload.choices : undefined,
      },
    );
    await recordImport(workspaceId, user.id, page.id, "chatgpt");
    revalidatePath("/w", "layout");
    return respond({ id: page.id, slug: page.workspace.slug });
  } catch (err) {
    if (err instanceof ImportProblem)
      return error(err.issue, err.issue === "denied" ? 403 : 400);
    return error(payload.action === "share" ? "unavailable" : "network", 502);
  }
}
