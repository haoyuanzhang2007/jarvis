import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canEditContent, getWorkspaceAccess } from "@/lib/permissions";
import { pageScopeFor } from "@/lib/guest-access";
import { getTrash, getWorkspaceBySlug } from "@/server/queries";
import { TrashList } from "@/components/trash-list";
import { t } from "@/lib/i18n";

export const metadata = { title: "Trash" };

/** Trash: everything the workspace archived, with restore and permanent delete. */
export default async function TrashPage({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{q?: string | string[]}>;
}) {
  const raw = (await searchParams)?.q;
  const term = (Array.isArray(raw) ? raw[0] : raw)?.slice(0,1000) ?? "";
  const { slug } = await params;
  const user = await requireUser();
  const locale = user.locale ?? "en";
  const workspace = await getWorkspaceBySlug(slug);
  if (!workspace) notFound();
  const access = await getWorkspaceAccess(user.id, workspace.id);
  if (!access) notFound();
  // The trash lists page *titles*, so a guest may only see the trashed pages
  // in their scope — the same scope the library page and the page route use.
  const visiblePageIds = await pageScopeFor(user.id, workspace.id, access.role);

  const pages = await getTrash(workspace.id, visiblePageIds);

  return (
    <div className="workspace-tool tool-trash">
      <h1 className="mt-2 mb-1 flex items-center gap-2 text-title font-semibold tracking-title">
        {t(locale, "trash")}
      </h1>
      <p className="mb-6 text-sm text-muted">
        {t(locale, "trashIntro")}
      </p>

      <TrashList key={term} initialTerm={term} base={"/w/"+slug}
        workspaceId={workspace.id}
        locale={locale}
        canEdit={canEditContent(access.role)}
        pages={pages.map((page) => ({
          id: page.id,
          title: page.title,
          icon: page.icon,
          type: page.type,
          parentId: page.parentId,
          deletedAt: page.deletedAt ? page.deletedAt.toISOString() : null,
        }))}
      />
    </div>
  );
}
