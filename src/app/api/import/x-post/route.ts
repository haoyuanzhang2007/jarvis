import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/api-guard";
import { readJsonBody, bodyReadError } from "@/lib/body-limit";
import { localMode, localRequest } from "@/lib/local-mode";
import { canEditContent, getWorkspaceAccess } from "@/lib/permissions";
import { xPostLink, XPostError, type XPostIssue } from "@/lib/x-post";
import { prepareXPost } from "@/server/x-post/save";

export const runtime = "nodejs";
const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
const fail = (error: XPostIssue, status = 400) => reply({ error }, status);

export async function POST(request: Request) {
  const h = request.headers;
  if (
    !localMode() ||
    !localRequest(h) ||
    h.get("x-latent-import") !== "xpost" ||
    h.get("content-type")?.split(";")[0] !== "application/json"
  )
    return fail("access", 403);
  const user = await getCurrentUser();
  if (!user) return fail("access", 401);
  const limited = rateLimit(request, "x-post-import", 24, 60000, {
    userId: user.id,
  });
  if (limited) return limited;
  let body;
  try {
    body = await readJsonBody<Record<string, unknown>>(request, 8192);
  } catch (e) {
    return bodyReadError(e);
  }
  const { workspaceId, pageId, url } = body ?? {};
  const link = xPostLink(url);
  if (!link) return fail("link");
  if (
    typeof workspaceId !== "string" ||
    !workspaceId ||
    workspaceId.length > 120
  )
    return fail("access", 403);
  if (typeof pageId !== "string" || !pageId || pageId.length > 120)
    return fail("destination", 403);
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access || !canEditContent(access.role)) return fail("access", 403);
  try {
    const result = await prepareXPost(
      { workspaceId, userId: user.id, role: access.role },
      {
        id: link.id,
        pageId,
        zh: body.zh === true,
        textOnly: body.textOnly === true,
      },
      AbortSignal.any([request.signal, AbortSignal.timeout(60000)]),
    );
    return reply(result);
  } catch (e) {
    if (e instanceof XPostError)
      return fail(e.issue, e.issue === "destination" ? 403 : 422);
    if (
      e instanceof Error &&
      (e.name === "TimeoutError" || e.name === "AbortError")
    )
      return fail("unavailable", 408);
    return fail("save", 500);
  }
}
