"use server";

import { localMode } from "@/lib/local-mode";
import { randomUUID } from "node:crypto";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  canPerformWorkspaceAction,
  getWorkspaceAccess,
} from "@/lib/permissions";
import {
  parseSidebarLayout,
  parseSidebarPresets,
  type PersonalSidebar,
  type SidebarPreset,
  type SidebarSnapshot,
} from "@/lib/sidebar-tabs";
import { readSidebar } from "@/server/sidebar-presets";

type Request = { workspaceId: string; revision: string | null } & (
  | { type: "personal"; layout: PersonalSidebar }
  | { type: "presets"; presets: SidebarPreset[]; personal?: {revision:string;layout:PersonalSidebar} }
);
const forbidden = { error: "Access denied" } as const;
const invalid = { error: "Check your sidebar layout" } as const;

/** Do not trust the client to choose a member. A version mismatch is recoverable:
 * return the actual current layout without retrying over another window's edit. */
export async function saveSidebarAction(
  input: Request,
): Promise<
  | { error: string }
  | { device: true }
  | { current: SidebarSnapshot }
  | { revision: string; personal?: {revision:string;layout:PersonalSidebar} }
> {
  const user = await requireUser();
  if (
    !input ||
    typeof input.workspaceId !== "string" ||
    input.workspaceId.length > 128 ||
    (input.revision !== null &&
      (typeof input.revision !== "string" ||
        !input.revision ||
        input.revision.length > 96))
  )
    return invalid;
  const { workspaceId, revision: previous } = input;
  const userId = user.id;
  const role = (await getWorkspaceAccess(userId, workspaceId))?.role;
  const admin = input.type === "presets";
  if (
    !canPerformWorkspaceAction(role, admin ? "manageSettings" : "editContent")
  )
    return forbidden;
  const layout =
    input.type === "personal" ? parseSidebarLayout(input.layout) : null;
  const presets = admin ? parseSidebarPresets(input.presets) : null;
  if (!layout && !presets) return invalid;
  // An owner may apply a reordered preset to their own local sidebar
  // and the workspace together. Both updates must succeed or roll back.
  const sync = localMode() && input.type === "presets" ? input.personal : undefined;
  const aligned = sync && parseSidebarLayout(sync.layout);
  if (sync !== undefined && (!aligned || typeof sync.revision !== "string" || !sync.revision || sync.revision.length > 96)) return invalid;
  const revision = randomUUID();
  const stale = new Error("Sidebar revision mismatch");
  try {
    const changed = await prisma.$transaction(async (tx) => {
      const actor = await tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
        select: { role: true },
      });
      const current =
        actor?.role ??
        ((await tx.workspace.findFirst({
          where: { id: workspaceId, ownerId: userId },
          select: { id: true },
        }))
          ? "OWNER"
          : undefined);
      if (
        !canPerformWorkspaceAction(
          current,
          admin ? "manageSettings" : "editContent",
        )
      )
        return "denied";
      if (presets) {
        if (previous === null)
          await tx.workspaceSidebar.create({
            data: { workspaceId, presets, revision },
          });
        else {
          const result = await tx.workspaceSidebar.updateMany({
            where: { workspaceId, revision: previous },
            data: { presets, revision },
          });
          if (result.count !== 1) return 0;
        }
        if (sync && aligned) {
          const result = await tx.memberSidebar.updateMany({
            where: {workspaceId,userId,revision:sync.revision},
            data:{layout:aligned,revision},
          });
          if (result.count !== 1) throw stale;
        }
      } else if (layout) {
        if (!actor) return "device";
        if (previous === null)
          await tx.memberSidebar.create({
            data: { workspaceId, userId, layout, revision },
          });
        else
          return (
            await tx.memberSidebar.updateMany({
              where: { workspaceId, userId, revision: previous },
              data: { layout, revision },
            })
          ).count;
      }
      return 1;
    });
    if (changed === "denied") return forbidden;
    if (changed === "device") return { device: true } as const;
    if (changed) return { revision, ...(aligned ? {personal:{revision,layout:aligned}} : {}) };
  } catch (e) {
    if (e !== stale && (!e || typeof e !== "object" || !("code" in e) || e.code !== "P2002"))
      throw e;
  }
  const live = (await getWorkspaceAccess(userId, workspaceId))?.role;
  if (!canPerformWorkspaceAction(live, "editContent")) return forbidden;
  return { current: await readSidebar(workspaceId, userId) };
}

export async function loadSidebarAction(workspaceId: string) {
  const user = await requireUser();
  if (
    typeof workspaceId !== "string" ||
    !canPerformWorkspaceAction(
      (await getWorkspaceAccess(user.id, workspaceId))?.role,
      "editContent",
    )
  )
    return forbidden;
  return readSidebar(workspaceId, user.id);
}
