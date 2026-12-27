import { cache } from "react";
import { requireUser } from "@/lib/auth";
import { getWorkspaceAccess } from "@/lib/permissions";

// One render can include the workspace, settings layout and multiple panels.
// React shares these promises only during that render. Mutations still resolve
// their own actor and permissions at the time of the write.
export const renderUser = cache(() => requireUser());
export const renderAccess = cache((userId: string, workspaceId: string) =>
  getWorkspaceAccess(userId, workspaceId));
export const renderCodexOwner = cache(async (workspaceId: string, userId: string) => {
  const { codexOwner } = await import("@/server/codex/access");
  return codexOwner(workspaceId, userId);
});
