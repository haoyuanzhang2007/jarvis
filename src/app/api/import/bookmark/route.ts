import { localAccess } from "@/server/local-access";
import { readJsonBody, bodyReadError } from "@/lib/body-limit";
import { isHttpUrl } from "@/lib/embeds";
import { getWorkspaceAccess } from "@/lib/permissions";
import { canFileIn } from "@/server/page-destination";
import { previewPage } from "@/server/bookmark/preview";
import { previewResolver } from "@/server/bookmark/resolve";
import { saveBookmarkPictures } from "@/server/bookmark/save";

export const runtime = "nodejs";

const deny = (status: number) => new Response(null, { status });

/** Explicit editor action only. Page reads, shared views and ordinary link
 * pastes must never request fresh metadata or create attachments. */
export async function POST(request: Request) {
  const h = request.headers;
  if (!h.get("origin") || h.get("content-type")?.split(";")[0] !== "application/json") return deny(403);
  const auth = await localAccess(request, "bookmark", 40);
  if (auth instanceof Response) return auth;
  const { user, workspace: workspaceId } = auth;
  let body;
  try {
    body = await readJsonBody<Record<string, unknown>>(request, 12_288);
  } catch (error) {
    return bodyReadError(error);
  }
  const { pageId, url } = body ?? {};
  if (typeof url !== "string" || url.length > 8192 || !isHttpUrl(url)) return deny(400);
  if (typeof pageId !== "string" || !pageId || pageId.length > 120) return deny(403);
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access) return deny(403);
  const actor = { userId: user.id, workspaceId, role: access.role };
  if (!(await canFileIn(actor, pageId, "PAGE"))) return deny(403);

  const cancel = new AbortController();
  const signal = AbortSignal.any([cancel.signal, request.signal, AbortSignal.timeout(12_000)]);
  const resolve = previewResolver(signal, true);
  const page = await previewPage(url, AbortSignal.any([signal, AbortSignal.timeout(6500)]), resolve).catch(
    () => null,
  );
  if (!page?.ok) return deny(page?.reason === "blocked" ? 400 : 502);

  // Deliver usable text immediately. Losing a slow thumbnail should not
  // hold back typing, navigation or saving the new title.
  const encoder = new TextEncoder();
  const line = (part: object) => encoder.encode(JSON.stringify(part) + "\n");
  const stream = new ReadableStream({
    async start(controller) {
      const { title, description } = page.meta;
      controller.enqueue(line({ title, description }));
      try {
        const paths = await saveBookmarkPictures(actor, pageId, page, resolve, signal);
        if (!signal.aborted) controller.enqueue(line(paths));
      } catch {
        // The first record remains a complete, usable text bookmark.
      } finally {
        if (!cancel.signal.aborted) controller.close();
      }
    },
    cancel() {
      cancel.abort();
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "private, no-store",
      "x-accel-buffering": "no",
    },
  });
}
