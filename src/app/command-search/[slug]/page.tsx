import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { searchScopeFor } from "@/lib/guest-access";
import { localMode, localRequest } from "@/lib/local-mode";
import { packWorkspaceIndex } from "@/lib/workspace-index";
import { getPageTree, getTeamspaces } from "@/server/queries";
import { workspaceRequest } from "@/server/workspace-request";
import { CommandWindow } from "@/components/command-window";

// Do not mount the workspace shell, meeting timers, chat or an editor in the
// auxiliary webview. Return the same readable subset as in-app Quick Find.
export default async function CommandSearchPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  if (!localMode() || !localRequest(await headers())) notFound();
  const { slug } = await params;
  const { user, workspace, access, scope } = await workspaceRequest(slug);
  const [tree, teams, readable] = await Promise.all([
    getPageTree(workspace.id, scope?.pageIds ?? null),
    getTeamspaces(workspace.id, scope?.teamspaceIds ?? null),
    searchScopeFor(user.id, workspace.id, access.role),
  ]);
  return (
    <CommandWindow
      tree={packWorkspaceIndex(
        readable ? tree.filter((page) => readable.has(page.id)) : tree,
      )}
      workspaceId={workspace.id}
      workspaceSlug={workspace.slug}
      workspaceName={workspace.name}
      locale={user.locale}
      canCreate={access.role !== "GUEST"}
      teamspaces={teams.map(({ id, name }) => ({ id, name }))}
    />
  );
}
