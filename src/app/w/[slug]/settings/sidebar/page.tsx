import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getWorkspaceBySlug } from "@/server/queries";
import {
  canPerformWorkspaceAction,
  getWorkspaceAccess,
} from "@/lib/permissions";
import { SidebarPresets } from "@/components/sidebar/presets";

export default async function SidebarSettings({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const workspace = await getWorkspaceBySlug(slug);
  if (!workspace) notFound();
  const access = await getWorkspaceAccess(user.id, workspace.id);
  if (!canPerformWorkspaceAction(access?.role, "manageSettings")) notFound();
  return <SidebarPresets />;
}
