import { localJson, localAccess } from "@/server/local-access";
import { getPageRowPreviewAction } from "@/server/actions/pages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A read-only hover must not queue behind or delay navigation and saves.
export async function GET(request: Request) {
  const access = await localAccess(request, "local-page-preview", 180);
  if (access instanceof Response) return access;
  const pageId = request.headers.get("x-latent-page");
  if (!pageId) return new Response(null, { status: 400 });
  const lines = await getPageRowPreviewAction(access.workspace, pageId);
  return lines === null ? new Response(null, { status: 404 }) : localJson(lines);
}
