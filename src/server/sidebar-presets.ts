import { prisma } from "@/lib/db";
import {
  BUILT_IN_TABS,
  parseSidebarLayout,
  parseSidebarPresets,
  type SidebarSnapshot,
} from "@/lib/sidebar-tabs";

/** Call after resolving membership. Guests get neither records nor preset titles. */
export async function readSidebar(
  workspaceId: string,
  userId: string,
): Promise<SidebarSnapshot> {
  const [personal, workspace] = await Promise.all([
    prisma.memberSidebar.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { layout: true, revision: true },
    }),
    prisma.workspaceSidebar.findUnique({
      where: { workspaceId },
      select: { presets: true, revision: true },
    }),
  ]);
  return {
    layout: parseSidebarLayout(personal?.layout),
    revision: personal?.revision ?? null,
    presets: parseSidebarPresets(workspace?.presets) ?? BUILT_IN_TABS,
    presetsRevision: workspace?.revision ?? null,
  };
}
