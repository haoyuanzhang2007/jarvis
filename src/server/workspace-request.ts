import { cache } from "react";
import { notFound } from "next/navigation";
import { renderUser, renderAccess } from "./render-access";
import { viewerScopeFor } from "@/lib/guest-access";
import { getUserWorkspaces, getWorkspaceBySlug } from "@/server/queries";

/**
 * The layout and page render in one Flight request. Share the same viewer
 * and access checks for this render only. Never use this in an action, MCP
 * call or background job, where the actor or permissions can change.
 */
export const workspaceRequest = cache(async (slug: string) => {
  const user = await renderUser();
  const workspace = await getWorkspaceBySlug(slug, user.id);
  if (!workspace) notFound();
  const access = workspace.viewerRole === undefined
    ? await renderAccess(user.id, workspace.id)
    : { role: workspace.viewerRole };
  if (!access) notFound();
  const scope = await viewerScopeFor(user.id, workspace.id, access.role);
  return { user, workspace, access, scope };
});

export const workspaceListForRender = cache((userId: string) => getUserWorkspaces(userId));

