import { workspaceListForRender, workspaceRequest } from "@/server/workspace-request";
import { warmDesktopRoutes } from "@/server/warm-desktop-routes";
import { resolveAiConfig } from "@/lib/ai-provider";
import { searchScopeFor } from "@/lib/guest-access";
import { chatModelInfo } from "@/lib/chat-model";
import {
  getFavorites,
  getPageTree,
  getUnreadNotificationCount,
} from "@/server/queries";
import { skillsFor } from "@/server/agent/skills";
import { profileFor } from "@/server/agent/profile";
import { packWorkspaceIndex } from "@/lib/workspace-index";
import { readSidebar } from "@/server/sidebar-presets";
import {agentCards} from "@/server/agent/custom";
import { getWorkspaceShellDatasets } from "@/server/workspace-shell";
import { LocalTemplateClock } from "@/components/database/local-template-clock";
import { headers } from "next/headers";
import { prisma } from "@/lib/db";
import { nextLocalWakeAt } from "@/server/local-schedule";
import { localMode, localRequest } from "@/lib/local-mode";
import { guideStep } from "@/lib/local-guide";
import { WorkspaceShell } from "@/components/workspace-shell";
// Keep pane styles in the workspace stylesheet. WebKit can abort dynamically
// injected stylesheets if a reload overlaps background settings preparation.
import "@/components/meeting-filing-settings.css";
import "@/components/import-discover.css";

export default async function WorkspaceLayout({
  children,
  panels,
  params,
}: {
  children: React.ReactNode;
  panels?: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const {user, workspace, access, scope} = await workspaceRequest(slug);
  const visiblePageIds = scope?.pageIds ?? null;
  const visibleTeamspaceIds = scope?.teamspaceIds ?? null;

  const localOwner = localMode() && access.role === "OWNER" && localRequest(await headers());
  if (localOwner && workspace.ownerId === user.id) warmDesktopRoutes();
  const actor = { workspaceId: workspace.id, userId: user.id };
  const [workspaces, tree, favorites, unreadCount, shell, aiConfig, readableIds, sidebar, nextDue] = await Promise.all([
    workspaceListForRender(user.id),
    getPageTree(workspace.id, visiblePageIds),
    getFavorites(user.id, workspace.id, visiblePageIds),
    getUnreadNotificationCount(user.id,workspace.id),
    // The chat log, the calendars, the projects and the ticket count are
    // workspace-scoped, not page-scoped: `getWorkspaceShellDatasets` hands a
    // guest none of them. The teamspaces follow the viewer's teamspace scope,
    // so a guest sees the teamspaces their own pages live in — and only those.
    getWorkspaceShellDatasets({
      workspaceId: workspace.id,
      viewerId: user.id,
      role: access.role,
      visibleTeamspaceIds,
    }),
    resolveAiConfig(workspace.id),
    searchScopeFor(user.id, workspace.id, access.role),
    access.role === "GUEST" ? undefined : readSidebar(workspace.id,user.id),
    // A failed read keeps the existing startup check. An empty schedule
    // needs no follow-up request during the first user interaction.
    localOwner ? nextLocalWakeAt(prisma, actor).catch(() => undefined) : null,
  ]);

  const [agentProfile,agentSkills,agents]=aiConfig?.provider==="codex" && access.role==="OWNER"
    ? await Promise.all([profileFor(actor),skillsFor(actor),agentCards(actor)]) : [];
  return (
    <WorkspaceShell
      local={localMode()}
      initialGuide={localOwner && workspace.ownerId === user.id ? guideStep(workspace.localGuideStep) : null}
      sidebar={sidebar}
      agentProfile={agentProfile}
      agentSkills={agentSkills} agents={agents}
      panels={panels}
      workspace={{
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        icon: workspace.icon,
        role: access.role,
      }}
      workspaces={workspaces}
      tree={packWorkspaceIndex(tree)}
      searchablePageIds={readableIds ? [...readableIds] : undefined}
      teamspaces={shell.teamspaces}
      chatThreads={shell.chatThreads}
      meetingEvents={shell.meetingEvents}
      calendarFeeds={shell.calendarFeeds}
      projects={shell.projects}
      aiModel={aiConfig ? aiConfig.model : "no model"}
      chatModel={chatModelInfo({
        provider: aiConfig?.provider,
        routing: aiConfig?.routing,
        model: aiConfig?.model,
        // A deployment that names only a base URL resolves to `custom`; the host is
        // what lets the picker offer that provider's models.
        baseUrl: aiConfig?.baseUrl,
        // `resolveAiConfig` falls back to the environment, and returns null when
        // nothing is configured at all - the picker tells those apart.
        source: aiConfig?.source ?? "none",
      })}
      openTickets={shell.openTickets}
      favorites={favorites}
      user={{ id:user.id,name: user.name, email: user.email }}
      unreadCount={unreadCount}
      locale={user.locale}
    >
      {localOwner && <LocalTemplateClock workspaceId={workspace.id} initialDue={nextDue} />}
      {children}
    </WorkspaceShell>
  );
}
