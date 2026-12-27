import { localJson, localAccess } from "@/server/local-access";
import { listWorkspaceTemplatesAction } from "@/server/actions/home-templates";
import type { PageTemplate } from "@/lib/template-gallery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await localAccess(request, "local-home-templates");
  if (access instanceof Response) return access;
  const result = await listWorkspaceTemplatesAction({ workspaceId: access.workspace, sort: "name" });
  if (!("ok" in result)) return new Response(null, { status: 403 });

  // The Home cards need only the title and summary fields. Keep document
  // snapshots and the second copy in the grouped catalogue on the server.
  const templates = result.templates.map(({
    id, name, icon, tags, scope, blockCount, sourcePageId, createdAt, updatedAt, usageCount,
  }): PageTemplate => ({
    id, name, icon, tags, scope, blockCount, sourcePageId, createdAt, updatedAt, usageCount,
  }));
  return localJson({ ok: true, templates });
}
