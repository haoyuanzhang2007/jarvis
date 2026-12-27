import { Library } from "@/components/library";
import { searchScopeFor } from "@/lib/guest-access";
import { prisma } from "@/lib/db";
import { workspaceRequest } from "@/server/workspace-request";
import { meetingIndex } from "@/server/queries/meeting-index";
import type { LibraryMeta } from "@/lib/library-index";

export const metadata = { title: "Library" };

/** The shell has the display tree. Load only the additional table fields,
 * using read scope so navigation-only ancestors reveal no activity. */
export default async function LibraryPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ slug }, { tab }] = await Promise.all([params, searchParams]);
  const { user, workspace, access, scope } = await workspaceRequest(slug);
  const guest = scope !== null;
  const readable = await searchScopeFor(user.id, workspace.id, access.role);
  const meeting = tab === "meetings" && !guest;
  const routines = tab==="routines" && !guest;
  const [rows, notes, schedules] = await Promise.all([
    meeting || routines
      ? []
      : prisma.page.findMany({
          where: {
            workspaceId: workspace.id,
            deletedAt: null,
            isArchived: false,
            ...(readable ? { id: { in: [...readable] } } : {}),
          },
          select: {
            id: true,
            createdAt: true,
            updatedAt: true,
            favorites: {
              where: { userId: user.id },
              select: { id: true },
              take: 1,
            },
            ...(!guest ? { createdBy: { select: { name: true } } } : {}),
          },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        }),
    meeting ? meetingIndex(workspace.id) : [],
    routines ? import("@/server/agent/routines").then(({routineLibrary})=>
      routineLibrary({userId:user.id,workspaceId:workspace.id},user.locale)) : [],
  ]);
  const metadata: LibraryMeta[] = rows.map((row) => [
    row.id,
    row.createdAt.getTime(),
    row.updatedAt.getTime(),
    row.createdBy?.name ?? "",
    row.favorites.length > 0,
  ]);
  return (
    <Library
      slug={slug}
      workspaceId={workspace.id}
      locale={user.locale}
      guest={guest}
      userId={user.id}
      metadata={metadata}
      notes={notes}
      routines={schedules}
      now={Date.now()}
    />
  );
}
