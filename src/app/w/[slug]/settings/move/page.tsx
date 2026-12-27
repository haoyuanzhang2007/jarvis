import { isEmoji } from "@/lib/page-icon";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getWorkspaceAccess } from "@/lib/permissions";
import { pageScopeFor } from "@/lib/guest-access";
import { getPageTree, getUserWorkspaces, getWorkspaceBySlug } from "@/server/queries";
import type { PageTreeNode } from "@/server/queries";
import {
  executeWorkspaceMoveAction,
  previewWorkspaceMoveAction,
} from "@/server/actions/move-workspace";
import { Section } from "@/components/ui/section";
import { t } from "@/lib/i18n";

export const metadata = { title: "Move pages" };

/**
 * Settings → Move pages (`/w/[slug]/settings/move`).
 *
 * The reachable entry point for the cross-workspace move feature. It is a thin
 * server shell: pick a source page (its whole subtree moves) and a destination
 * workspace the user belongs to, preview the pure plan (`@/lib/workspace-move`
 * wired through `previewWorkspaceMoveAction`), then confirm. The confirm posts
 * to an inline server action that re-plans and writes through
 * `executeWorkspaceMoveAction` — the preview is never trusted, and every
 * refusal is recomputed server-side.
 *
 * The selection is a plain GET form (no client component): the preview is a
 * re-render with `?source=&to=` search params, and the confirm is a POST.
 */
export default async function MovePagesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ source?: string; to?: string; error?: string }>;
}) {
  const { slug } = await params;
  const { source, to, error } = await searchParams;
  const user = await requireUser();
  const locale = user.locale ?? "en";
  const zh = locale.startsWith("zh");
  const workspace = await getWorkspaceBySlug(slug);
  if (!workspace) notFound();
  const access = await getWorkspaceAccess(user.id, workspace.id);
  if (!access) notFound();
  // Guests only see the pages that were shared with them.
  const visiblePageIds = await pageScopeFor(user.id, workspace.id, access.role);

  const [pages, allWorkspaces] = await Promise.all([
    getPageTree(workspace.id, visiblePageIds),
    getUserWorkspaces(user.id),
  ]);
  const destinations = allWorkspaces.filter((candidate) => candidate.id !== workspace.id);

  const byId = new Map(pages.map((page) => [page.id, page]));
  const depthOf = (page: PageTreeNode): number => {
    let depth = 0;
    let parent = page.parentId;
    const guard = new Set<string>();
    while (parent && !guard.has(parent)) {
      guard.add(parent);
      depth += 1;
      parent = byId.get(parent)?.parentId ?? null;
    }
    return depth;
  };

  const preview =
    source && to
      ? await previewWorkspaceMoveAction({ sourcePageId: source, targetWorkspaceId: to })
      : null;

  /** Confirm: re-plan server-side and write; redirect to the moved page. */
  async function confirmMove(formData: FormData) {
    "use server";
    const sourcePageId = String(formData.get("source") ?? "");
    const targetWorkspaceId = String(formData.get("to") ?? "");
    const result = await executeWorkspaceMoveAction({ sourcePageId, targetWorkspaceId });
    if ("ok" in result) {
      redirect(
        result.targetPageId
          ? `/w/${result.targetSlug}/${result.targetPageId}`
          : `/w/${result.targetSlug}`,
      );
    }
    redirect(
      `/w/${slug}/settings/move?source=${encodeURIComponent(sourcePageId)}&to=${encodeURIComponent(
        targetWorkspaceId,
      )}&error=${encodeURIComponent(result.error)}`,
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] px-8 py-12">
      <header className="settings-intro mb-8">
        <h1>{zh ? "移动页面" : "Move pages to another workspace"}</h1>
        <p>
          {zh ? "将页面和它的子页面一起移动。确认前可以预览内部链接、嵌入内容和引用的变化。"
            : "Move a page and its subpages together. Preview changes to links, embeds and references before confirming."}
        </p>
      </header>

      {error && (
        <p role="alert" className="mb-4 rounded-card border border-danger/40 bg-danger-soft px-3 py-2 text-sm">
          {error}
        </p>
      )}

      <form
        method="GET"
        className="settings-move-form flex flex-wrap items-end gap-3"
        aria-label={t(locale, "chooseAMove")}
      >
        <label className="flex min-w-56 flex-col gap-1 text-xs text-muted">
          {zh ? "来源页面" : "Source page"}
          <select
            name="source"
            disabled={!destinations.length}
            required
            defaultValue={source ?? ""}
            className="h-9 rounded-control border border-border bg-bg px-2 text-sm text-fg"
          >
            <option value="">{zh ? "选择页面…" : "Select a page…"}</option>
            {destinations.length > 0 && pages.map((page) => (
              <option key={page.id} value={page.id}>
                {"\u00A0".repeat(depthOf(page) * 2)}
                {isEmoji(page.icon) ? `${page.icon} ` : ""}
                {page.title || (zh ? "无标题" : "Untitled")}
              </option>
            ))}
          </select>
        </label>

        <label className="flex min-w-56 flex-col gap-1 text-xs text-muted">
          {zh ? "目标工作区" : "Destination workspace"}
          <select
            name="to"
            disabled={!destinations.length}
            required
            defaultValue={to ?? ""}
            className="h-9 rounded-control border border-border bg-bg px-2 text-sm text-fg"
          >
            <option value="">{zh ? "选择工作区…" : "Select a workspace…"}</option>
            {destinations.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.icon ? `${candidate.icon} ` : ""}
                {candidate.name}
              </option>
            ))}
          </select>
        </label>

        <button
          type="submit"
          disabled={!destinations.length}
          className="focus-ring u-interactive inline-flex h-9 items-center rounded-control border border-border px-3 text-sm hover:bg-surface-2"
        >
          {zh ? "预览" : "Preview"}
        </button>
      </form>

      {destinations.length === 0 && (
        <p className="mt-3 text-xs text-muted">
          {zh ? "当前只有一个工作区。创建另一个工作区后，就可以在这里移动页面。" : "You need a second workspace to move pages."}
        </p>
      )}

      {preview && !preview.ok && (
        <p role="alert" className="mt-6 rounded-card border border-danger/40 bg-danger-soft px-3 py-2 text-sm">
          {preview.error}
        </p>
      )}

      {preview && preview.ok && (
        <Section
          className="mt-8 rounded-lg border border-border p-4"
          aria-label={t(locale, "movePreview")}
          title={
            <>
              {preview.sourcePageTitle || (zh ? "无标题" : "Untitled")} → {preview.targetName}
            </>
          }
        >
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-muted">{zh ? "页面" : "Pages"}</dt>
              <dd className="tabular-nums">{preview.summary.pageCount}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{zh ? "新增顶层页面" : "New top-level"}</dt>
              <dd className="tabular-nums">{preview.summary.rootIds.length}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{zh ? "待更新成员" : "Memberships queued"}</dt>
              <dd className="tabular-nums">{preview.summary.membershipCount}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{zh ? "提醒" : "Warnings"}</dt>
              <dd className="tabular-nums">{preview.summary.warningCount}</dd>
            </div>
          </dl>

          {!preview.access.allowed && (
            <div className="mt-4 rounded-card border border-danger/40 bg-danger-soft px-3 py-2">
              <p className="text-sm font-medium text-danger">
                {zh ? "无法移至目标工作区" : "The destination workspace refuses this move"}
              </p>
              <ul className="mt-1 list-inside list-disc text-xs text-muted">
                {preview.access.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {!preview.validation.ok && (
            <div className="mt-4 rounded-card border border-danger/40 bg-danger-soft px-3 py-2">
              <p className="text-sm font-medium text-danger">{zh ? "移动方案无效" : "The plan is not valid"}</p>
              <ul className="mt-1 list-inside list-disc text-xs text-muted">
                {preview.validation.errors.map((planError) => (
                  <li key={planError}>{planError}</li>
                ))}
              </ul>
            </div>
          )}

          {preview.collisions.length > 0 && (
            <div className="mt-4">
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted">
                {zh ? "同名页面" : "Title collisions"} ({preview.collisions.length})
              </h3>
              <ul className="mt-1 space-y-1 text-xs text-muted">
                {preview.collisions.map((collision) => (
                  <li key={`${collision.incomingId}-${collision.kind}-${collision.existingId}`}>
                    {zh ? "目标工作区已有名为“" + collision.value + "”的页面，仍可以继续移动。" :
                      <>A page named “{collision.value}” already exists. You can still move this page.</>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {preview.warnings.length > 0 && (
            <div className="mt-4">
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted">
                {zh ? "提醒" : "Warnings"} ({preview.warnings.length})
              </h3>
              <ul className="mt-1 space-y-1 text-xs text-muted">
                {preview.warnings.map((warning, index) => (
                  <li key={`${warning.code}-${warning.pageId ?? ""}-${warning.refId ?? ""}-${index}`}>
                    {warning.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {preview.canConfirm ? (
            <form action={confirmMove} className="mt-5">
              <input type="hidden" name="source" value={preview.sourcePageId} />
              <input type="hidden" name="to" value={preview.targetWorkspaceId} />
              <button
                type="submit"
                className="focus-ring u-interactive inline-flex h-9 items-center rounded-control bg-action px-3 text-sm font-medium text-action-fg hover:opacity-90"
              >
                {zh ? "将 " + preview.summary.pageCount + " 个页面移至 " + preview.targetName :
                  <>Move {preview.summary.pageCount} page{preview.summary.pageCount === 1 ? "" : "s"} to {preview.targetName}</>}
              </button>
            </form>
          ) : (
            <p className="mt-5 text-xs text-muted">
              {zh ? "请先解决上面列出的问题。" : "This move cannot be confirmed until the refusals above are resolved."}
            </p>
          )}
        </Section>
      )}
    </div>
  );
}
