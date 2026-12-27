import { localMode } from "@/lib/local-mode";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getWorkspaceAccess } from "@/lib/permissions";
import { getWorkspaceBySlug } from "@/server/queries";
import { ImportCenter } from "@/components/import-center";

/** Settings → Import (`/w/[slug]/settings/import`). */
export default async function ImportSettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const workspace = await getWorkspaceBySlug(slug);
  if (!workspace) notFound();
  const access = await getWorkspaceAccess(user.id, workspace.id);
  if (!access) notFound();
  const locale = user.locale ?? "en";

  return (
    <ImportCenter
      workspace={{ id: workspace.id, slug: workspace.slug }}
      local={localMode()}
      locale={locale}
    />
  );
}
