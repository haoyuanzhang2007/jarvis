import { notFound } from "next/navigation";
import { workspaceRequest } from "@/server/workspace-request";
import { localMode } from "@/lib/local-mode";
import { Shelf } from "@/components/shelf/shelf";

export default async function ShelfPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { workspace, user, access, scope } = await workspaceRequest(slug);
  if (
    !localMode() ||
    access.role !== "OWNER" ||
    workspace.ownerId !== user.id ||
    scope
  )
    notFound();
  return (
    <Shelf
      key={workspace.id}
      workspaceId={workspace.id}
      slug={slug}
      locale={user.locale}
    />
  );
}
