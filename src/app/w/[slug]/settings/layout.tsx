import { supportsDesktopServices } from "@/lib/desktop-host";
import type { ReactNode } from "react";
import { workspaceRequest } from "@/server/workspace-request";
import { renderCodexOwner } from "@/server/render-access";
import { localMode } from "@/lib/local-mode";
import { canManageMembers, canPerformWorkspaceAction } from "@/lib/permissions";
import { SettingsFrame } from "./settings-frame";

export default async function SettingsLayout({ params, children }: {
  params: Promise<{ slug: string }>;
  children: ReactNode;
}) {
  const { slug } = await params;
  const { user, workspace, access } = await workspaceRequest(slug);

  return (
    <SettingsFrame
      slug={workspace.slug}
      codex={Boolean(await renderCodexOwner(workspace.id, user.id))}
      name={workspace.name}
      userName={user.name}
      userPhoto={localMode()?user.avatarUrl:null}
      locale={user.locale ?? "en"}
      manage={canManageMembers(access.role)}
      directory={canPerformWorkspaceAction(access.role, "viewMemberDirectory")}
      local={localMode()}
      oneDrive={supportsDesktopServices() && localMode() && access.role === "OWNER" && workspace.ownerId === user.id}
    >
      {children}
    </SettingsFrame>
  );
}
