import { logActivity } from "@/lib/activity";
import type { ImportFormat } from "@/lib/document-import";

/** Record committed imports only. Resolve titles against the current page
 * tree on display so that a renamed or removed page never leaks its old name. */
export async function recordImport(
  workspaceId: string,
  actorId: string,
  targetId: string,
  source: ImportFormat,
  count = 1,
) {
  if (!targetId) return;
  await logActivity({
    actorId,
    workspaceId,
    targetId,
    targetType: "page",
    action: "page.imported",
    meta: { source, count },
  });
}
