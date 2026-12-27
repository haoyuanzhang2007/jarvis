import { prisma } from "@/lib/db";
import { getWorkspaceAccess } from "@/lib/permissions";
import { getPageReferences } from "@/server/backlinks";
import { localAccess, localJson } from "@/server/local-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The full link graph is only available to the verified local workspace
// owner. Guests and shared workspaces keep the scope-aware server panel.
export async function GET(request: Request) {
  const actor = await localAccess(request, "local-references", 240);
  if (actor instanceof Response) return actor;
  const pageId = request.headers.get("x-latent-page");
  if (!pageId || !/^[\w-]{1,150}$/.test(pageId)) return new Response(null, { status: 400 });
  const { workspace, user } = actor;
  const access = await getWorkspaceAccess(user.id, workspace);
  if (access?.role !== "OWNER") return new Response(null, { status: 404 });
  const page = await prisma.page.findFirst({
    where: {
      id: pageId, workspaceId: workspace, deletedAt: null, type: "PAGE",
      workspace: { ownerId: user.id },
    },
    select: { title: true },
  });
  if (!page) return new Response(null, { status: 404 });
  try {
    return localJson(await getPageReferences(workspace, pageId, page.title, null, request.signal));
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 204 });
    throw error;
  }
}
