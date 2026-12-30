import { rateLimit } from "@/lib/api-guard";
import { getCurrentUser } from "@/lib/auth";
import { getWorkspaceAccess } from "@/lib/permissions";
import { getUnreadNotificationCount } from "@/server/queries/notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Same actor and workspace scope as the inbox panel. A badge change must
 * not queue a refresh of the note behind an unrelated comment action. */
export async function GET(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  const workspace = request.headers.get("x-latent-workspace");
  if (site && site !== "same-origin") return new Response(null, { status: 403 });
  if (!workspace || !/^[\w-]{1,150}$/.test(workspace)) return new Response(null, { status: 400 });
  const user = await getCurrentUser();
  const limited = rateLimit(request, "inbox-count", 120, 60_000, { userId: user?.id });
  if (limited) return limited;
  if (!user) return new Response(null, { status: 401 });
  if (!(await getWorkspaceAccess(user.id, workspace))) return new Response(null, { status: 404 });
  const count = await getUnreadNotificationCount(user.id, workspace);
  return Response.json({ count }, {
    headers: {
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
