"use server";
import { requireUser } from "@/lib/auth";
import { getWorkspaceAccess } from "@/lib/permissions";
import { meetingIndex } from "@/server/queries/meeting-index";

export async function meetingLinksAction(workspaceId: string, take: number) {
  const viewer = await requireUser();
  if (
    typeof workspaceId !== "string" ||
    !workspaceId ||
    workspaceId.length > 128 ||
    !Number.isInteger(take) ||
    take < 1 ||
    take > 100
  )
    return { error: "Invalid meeting list" };
  const access = await getWorkspaceAccess(viewer.id, workspaceId);
  if (!access || !["OWNER", "ADMIN", "MEMBER"].includes(access.role))
    return { error: "Access denied" };
  const rows = await meetingIndex(workspaceId, take);
  return { items: rows.map(({ id, title, icon }) => ({ id, title, icon })) };
}
