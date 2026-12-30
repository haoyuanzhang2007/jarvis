import { supportsDesktopServices } from "@/lib/desktop-host";
import { headers } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { localMode, localRequest } from "@/lib/local-mode";

/** A local account is a machine capability. Neither a workspace invitation
 * nor a remote API token confers access to the desktop's Codex session. */
export async function codexOwner(workspaceId: string, actorId?: string) {
  if (!workspaceId || !supportsDesktopServices() || !localMode()) return null;
  const incoming = await headers();
  if (!localRequest(incoming)) return null;
  const user = await getCurrentUser();
  if (!user || (actorId && actorId !== user.id)) return null;
  const workspace = await prisma.workspace.findFirst({
    where: { id: workspaceId, ownerId: user.id },
    select: { id: true },
  });
  return workspace ? user.id : null;
}
