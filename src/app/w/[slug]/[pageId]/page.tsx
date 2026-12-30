import { shelfDiscussion, type ShelfDiscussion } from "@/lib/shelf";
import { routeSeed } from "@/lib/document-chunks";
import { localMode } from "@/lib/local-mode";
import { localOwnerDocument } from "@/server/queries/local-document";
import { Suspense, type ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { cn } from "@/lib/utils";
import { displayDatabase, attachedSourceIds } from "@/server/queries/database-display";
import { prisma } from "@/lib/db";
import { workspaceListForRender, workspaceRequest } from "@/server/workspace-request";
import { t } from "@/lib/i18n";
import { agentCreation, agentEditor, latestEdit } from "@/server/page-attribution";
import { pageDiscussions } from "@/server/page-discussions";
import { canPerformWorkspaceAction } from "@/lib/permissions";
import { pageCapabilities } from "@/lib/page-access";
import { guestReadablePageIds } from "@/lib/guest-access";
import {
  getAncestorTrail,
  getDatabase,
  getPageDetail,
  getTeamspaces,
  getWorkspaceMembers,
} from "@/server/queries";
import { getPageReferences, type PageReferences } from "@/server/backlinks";
import { FindTitleScope } from "@/components/find-title";
import { PageTitle } from "@/components/page-title";
import { DeferredCommentPanel } from "@/components/deferred-comment-panel";
import { RecordDiscussionLayout } from "@/components/discussions/display";
import { DiscussionDocument } from "@/components/discussions/document";
import { DeferredBacklinks, LocalBacklinks } from "@/components/deferred-backlinks";
import { VersionHistory } from "@/components/version-history";
import type {
  DBProperty,
} from "@/components/database/database-view";

export default async function PageRoute({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; pageId: string }>;
  searchParams?: Promise<{ comment?: string | string[]; shelf?: string; v?: string }>;
}) {
  const { slug, pageId } = await params;
  const query = (await searchParams) ?? {};
  const focusCommentId =
    typeof query.comment === "string" && query.comment !== "" ? query.comment : undefined;
  const {user, workspace, access, scope} = await workspaceRequest(slug);
  const locale = user.locale ?? "en";
  const visiblePageIds = scope?.pageIds ?? null;
  const visibleTeamspaceIds = scope?.teamspaceIds ?? null;
  // The roster carries every member's name: it needs its own permission, so a
  // guest never receives it — not even in the RSC payload.
  const directory = canPerformWorkspaceAction(access.role, "viewMemberDirectory");

  /**
   * The page is loaded before the scope decision because the *type* decides
   * which guest scope applies (see below). The body itself is only rendered
   * after the decision — an out-of-scope page ends in `notFound()` either way.
   */
  const pageReadAt = Date.now();
  const local = localMode();
  const localOwner = local && access.role === "OWNER" && workspace.ownerId === user.id && !scope && directory;
  const snapshot = localOwner && !process.env.NEXT_PUBLIC_COLLAB_URL
    ? await localOwnerDocument(workspace.id, pageId, user.id)
    : null;
  const page = snapshot?.page ?? await getPageDetail(pageId);
  if (!page || page.workspaceId !== workspace.id) {
    notFound();
  }
  // A bookmarked or still-open route to a trashed page is not a 404: send the
  // visitor to the parent when possible, else the workspace home.
  if (page.deletedAt) {
    redirect(
      page.parentId
        ? `/w/${workspace.slug}/${page.parentId}`
        : `/w/${workspace.slug}`,
    );
  }

  /**
   * Guests may only open pages that were shared with them (or their own).
   *
   * Two scopes exist (`lib/guest-access.ts`):
   * - the **display** scope (`pageScopeFor`) also contains the *ancestors* of
   *   the shared pages, because the sidebar has to draw the breadcrumb chain
   *   down to a shared child. It stays the scope of every other page type -
   *   this change does not widen what a guest may open.
   * - the **read** scope (`guestReadablePageIds`) contains the shared pages
   *   and their whole subtree, never an ancestor. That is the guest rule of
   *   `lib/guest-access.ts`: a grant covers the page itself and its children.
   *
   * A **database** page follows the read scope: a guest who was given a single
   * row of a database must not open the database above it (that was the
   * finding), and a guest who was given a parent page may open the database
   * below it.
   *
   * The same read scope decides which relation *targets* of the database may
   * be resolved: a target outside it delivers no rows, no cell values and no
   * schema. Only a guest has a scope; every other role sees the workspace.
   */
  const isDatabase = page.type === "DATABASE";
  const guestReadScope =
    access.role === "GUEST"
      ? await guestReadablePageIds(user.id, workspace.id)
      : null;
  if (visiblePageIds) {
    const allowed = isDatabase ? guestReadScope : visiblePageIds;
    if (!allowed || !allowed.has(pageId)) notFound();
  }

  if (isDatabase && localOwner && !query.v && !query.comment && query.shelf !== "table") {
    const { shelfRoot } = await import("@/server/shelf/pages");
    if (await shelfRoot(workspace.id) === page.id) {
      const { Shelf } = await import("@/components/shelf/shelf");
      return <Shelf key={workspace.id} workspaceId={workspace.id} slug={slug} locale={locale} title={page.title} />;
    }
  }

  // The database list is a page list, so it carries the guest read scope: a
  // guest never receives the title of a database whose rows they cannot read.
  // Non-guests have no scope (`null`) and keep the whole workspace.
  const databasePageScope = guestReadScope ?? visiblePageIds;

  const [sourceIds, database, breadcrumbTrail, following, databases, userWorkspaces, members, pagePermissions, teamspaces, editSource, creator] = await Promise.all([
    isDatabase ? attachedSourceIds(page.id, workspace.id, guestReadScope) : [],
    page.type === "DATABASE" ? getDatabase(page.id, guestReadScope, { rowLimit: 100 }) : Promise.resolve(null),
    snapshot?.breadcrumbTrail ?? getAncestorTrail(workspace.id, page.id, page.parentId),
    snapshot?.following ?? prisma.pageFollow.findUnique({
      where: { userId_pageId: { userId: user.id, pageId: page.id } },
      select: { id: true },
    }),
    snapshot ? [] : prisma.page.findMany({
      where: {
        workspaceId: workspace.id,
        type: "DATABASE",
        deletedAt: null,
        ...(databasePageScope ? { id: { in: [...databasePageScope] } } : {}),
      },
      orderBy: { position: "asc" },
      select: { id: true, title: true, icon: true },
    }),
    snapshot?.userWorkspaces ?? workspaceListForRender(user.id),
    snapshot?.members ?? (directory ? getWorkspaceMembers(workspace.id) : []),
    // Only an owner can receive a snapshot. Its page capabilities do not
    // depend on an individual share grant.
    snapshot ? [] : prisma.pagePermission.findMany({
      where: { pageId: page.id, userId: user.id },
      select: { level: true },
      take: 1,
    }),
    snapshot?.teamspaces ?? getTeamspaces(workspace.id, visibleTeamspaceIds),
    local ? latestEdit(page.id, page.versions) : page.versions[0],
    local && access.role === "OWNER" && (!snapshot || snapshot.hasCreation)
      ? agentCreation(page.id, workspace.id, user.id) : null,
  ]);

  const capabilities = pageCapabilities(access.role, pagePermissions[0]?.level);
  const editable = capabilities.edit && !page.locked;
  const canComment = capabilities.comment;

  // Resolve the author after scope checks, normally from the directory we
  // already have. A departed editor may no longer be a workspace member.
  const editorId = editSource?.createdById;
  const assistant = local && editSource ? agentEditor(editSource) : creator?.name;
  const lastEditor = !editorId || editorId === page.createdBy?.id
    ? page.createdBy
    : members.find(({ id }) => id === editorId) ??
      await prisma.user.findUnique({ where: { id: editorId }, select: { name: true } });
  const {comments,commentAnchors}=pageDiscussions(page,user.id);

  // Only admit a database from the same workspace and the viewer's read
  // scope. A guest can be given just one row, without the parent schema.
  const parentDatabaseId = !database && page.parentId &&
    (snapshot?.parentDatabase ?? databases.some(candidate => candidate.id === page.parentId)) &&
    (!databasePageScope || databasePageScope.has(page.id)) ? page.parentId : null;
  let rowProperties: ReactNode = null;
  let saved: ShelfDiscussion | undefined;
  if (parentDatabaseId) {
    const parent = await prisma.page.findUnique({
      where: { id: parentDatabaseId, workspaceId: workspace.id, deletedAt: null, type: "DATABASE" },
      select: {
        locked: true,
        permissions: { where: { userId: user.id }, select: { level: true }, take: 1 },
      },
    });
    const rights = pageCapabilities(access.role, parent?.permissions[0]?.level);
    if (parent && rights.read) {
      const data = await getDatabase(parentDatabaseId, guestReadScope, { rowId: page.id });
      const row = data.rows.find(item => item.id === page.id);
      if (row && localOwner) {
        saved = shelfDiscussion(data.properties,
          id => row.propertyValues.find(cell => cell.propertyId === id)?.value,
          row.title, editable && rights.edit && !parent.locked);
      }
      if (row && !saved) {
        const { RowPageProperties } = await import("@/components/database/database-surface");
        rowProperties = (
          <RowPageProperties
            locale={locale}
            databasePageId={parentDatabaseId}
            workspaceId={workspace.id}
            editable={editable && rights.edit && !parent.locked}
            row={{
              id: row.id, title: row.title, icon: row.icon,
              discussed:row.comments?.flatMap(c=>c.propertyId?[c.propertyId]:[]),
              createdAt: row.createdAt.toISOString(),
              updatedAt: row.updatedAt.toISOString(),
              createdByName: row.createdBy?.name ?? null,
              lastEditedByName: data.lastEditedBy[row.id] ?? row.createdBy?.name ?? null,
              propertyValues: row.propertyValues.map(({ propertyId, value }) => ({ propertyId, value })),
            }}
            properties={data.properties.map(({ id, name, type, config }) => ({
              id, name, type, config: (config ?? null) as DBProperty["config"],
            }))}
            relationData={data.relationData}
            members={members.map(({ id, name }) => ({ id, name }))}
            config={data.views[0]?.config}
          />
        );
      }
    }
  }

  let surface: ReactNode;
  if (database) {
    const { DatabaseSurface } = await import("@/components/database/database-surface");
    surface = (
      <DatabaseSurface
        viewerId={user.id}
        locale={locale}
        databasePageId={page.id}
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
        {...displayDatabase(database)}
        sourceIds={sourceIds}
        manageSources={access.role !== "GUEST"}
        databases={databases}
        members={members.map((member) => ({ id: member.id, name: member.name }))}
        editable={editable}
        canShare={!local && capabilities.share}
        schemaLocked={page.schemaLocked}
      />
    );
  } else {
    const { PageEditor } = await import("@/components/editor/editor-surface");
    surface = (
      <PageEditor
        locale={locale}
        editorPlaceholder={t(locale, "editorPlaceholder")}
        pageId={page.id}
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
        breadcrumbTrail={breadcrumbTrail}
        seed={routeSeed(page.content, localOwner)}
        directoryJson={snapshot?.directory ? JSON.stringify(snapshot.directory) : undefined}
        pageVersion={localOwner ? page.updatedAt.toISOString() : undefined}
        desktopReadAt={localOwner ? pageReadAt : undefined}
        emptyReviewAt={local && access.role === "OWNER" && page.suggestionSession === null ? pageReadAt : undefined}
        commentAnchors={commentAnchors}
        editable={editable}
      />
    );
  }

  // Soft navigation can wait for the whole Flight stream, including the
  // graph scan inside Suspense. Let local owners open the editor first.
  const references = localOwner && page.type === "PAGE" && !rowProperties &&
    [workspace.id, page.id].every(id => /^[\w-]{1,150}$/.test(id)) ? (
    <LocalBacklinks
      key={page.id}
      pageId={page.id}
      workspaceId={workspace.id}
      workspaceSlug={workspace.slug}
      locale={locale}
      readAt={pageReadAt}
    />
  ) : (
    <Suspense fallback={null}>
      <PageReferencesPanel
        references={getPageReferences(workspace.id, page.id, page.title, guestReadScope ?? visiblePageIds)}
        workspaceSlug={workspace.slug}
        locale={locale}
        pageId={page.id}
      />
    </Suspense>
  );

  return (
    <RecordDiscussionLayout databaseId={parentDatabaseId}>
    <FindTitleScope key={page.id}>
    <div
      data-initial-margin={(!database && comments.some(c => c.blockId && !c.resolved)) || undefined}
      className={cn(
        "document-root",
        (page.fullWidth || database) && "document-wide",
        database && "document-database",
        page.smallText && "latent-page-small",
        page.font === "serif" && "latent-font-serif",
        page.font === "mono" && "latent-font-mono",
      )}
    >
      <PageTitle
        database={Boolean(database)}
        localInfo={local ? {
          userId: user.id, name: user.name, avatarUrl:user.avatarUrl,
          createdAt:page.createdAt.toISOString(), createdBy:creator?.name ?? page.createdBy?.name ?? user.name,
        } : undefined}
        backlinks={rowProperties ? null : references}
        pageId={page.id}
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
        workspaceName={workspace.name}
        canComment={canComment}
        visibilityLabel={local ? undefined : page.shareLinks.length ? "Shared" : page.teamspaceId ?
          teamspaces.find((space) => space.id === page.teamspaceId)?.name ?? "Teamspace"
          : members.length === 1 && access.role === "OWNER" ? t(locale, "privatePages") : workspace.name}
        initialTitle={page.title}
        edited={{
          updatedAt: page.updatedAt.toISOString(),
          lastEditedBy: assistant ?? lastEditor?.name ?? page.createdBy?.name ?? null,
        }}
        initialIcon={page.icon}
        initialCover={page.coverUrl}
        initialFavorite={page.isFavorite}
        initialFullWidth={page.fullWidth}
        initialSmallText={page.smallText}
        initialFont={page.font}
        initialLineSpacing={page.lineSpacing}
        canShare={!local && capabilities.share}
        initialSharedToken={!local && capabilities.share ? page.shareLinks[0]?.token ?? null : null}
        initialFollowing={Boolean(following)}
        initialLocked={page.locked}
        breadcrumbTrail={breadcrumbTrail}
        workspaces={userWorkspaces
          .filter((candidate) => candidate.id !== workspace.id)
          .map((candidate) => ({ id: candidate.id, name: candidate.name, slug: candidate.slug }))}
        members={members.map((member) => ({ id: member.id, name: member.name }))}
        teamspaces={teamspaces.map((teamspace) => ({ id: teamspace.id, name: teamspace.name, icon: teamspace.icon }))}
        editable={editable}
        locale={locale}
      />

      <div className="document-column">
      {rowProperties}
      {rowProperties ? references : null}
      <DiscussionDocument key={page.id} pageId={page.id} userId={user.id} initial={comments}>
      <DeferredCommentPanel
        alongsideEditor={!database}
        recordPage={!!rowProperties || !!saved}
        saved={saved}
        locale={locale}
        pageId={page.id}
        workspaceId={workspace.id}
        workspaceSlug={slug}
        comments={comments}
        currentUserId={user.id}
        viewer={{id:user.id,name:user.name,avatarUrl:user.avatarUrl}}
        canComment={canComment}
        focusCommentId={focusCommentId}
      />
      {surface}
      </DiscussionDocument>


      <section className="document-history">
        <VersionHistory
          pageId={page.id}
          locale={locale}
          current={{title:page.title,updatedAt:page.updatedAt.toISOString()}}
          versions={[]}
        />
      </section>

      </div>
    </div>
    </FindTitleScope>
    </RecordDiscussionLayout>
  );
}

/**
 * The reference lists stream in after the page shell. `getPageReferences` walks
 * the workspace's link graph, so awaiting it inside the `<Suspense>` boundary
 * above lets the editor paint first. An empty scan reserves no page space.
 */
async function PageReferencesPanel({
  references,
  workspaceSlug,
  pageId,
  locale,
}: {
  references: Promise<PageReferences>;
  workspaceSlug: string;
  pageId: string;
  locale: string;
}) {
  // A rejected scan resolves to `null` here so the panel can retry in place.
  const data = await references.catch(() => null);
  if (data === null) {
    return (
      <DeferredBacklinks
        pageId={pageId}
        items={[]}
        workspaceSlug={workspaceSlug}
        locale={locale}
        error={t(locale, "somethingWentWrong")}
      />
    );
  }
  return (
    <DeferredBacklinks
      pageId={pageId}
      items={data.linked}
      unlinked={data.unlinked}
      workspaceSlug={workspaceSlug}
      locale={locale}
    />
  );
}
