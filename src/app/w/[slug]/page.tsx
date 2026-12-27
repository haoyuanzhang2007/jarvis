import { PageGlyph } from "@/components/page-glyph";
import Link from "next/link";
import { WorkspaceHomeView } from "@/components/workspace-home";
import { workspaceRequest } from "@/server/workspace-request";
import { prisma } from "@/lib/db";
import { localMode } from "@/lib/local-mode";
import { canEditContent } from "@/lib/permissions";
import { getTrash } from "@/server/queries";
import { HomeGallery } from "@/components/home-gallery";
import { formatDate } from "@/lib/slug";
import { t } from "@/lib/i18n";
import { buildOnboardingChecklist } from "@/lib/onboarding";
import { dismissOnboardingAction } from "@/server/actions/onboarding";

async function onboarding(userId: string, workspaceId: string, slug: string) {
  const account = await prisma.user.findUnique({
    where: { id: userId },
    select: { onboardingDismissedAt: true },
  });
  if (account?.onboardingDismissedAt) return null;
  const [pages, databases, members, assets] = await Promise.all([
    prisma.page.count({ where: { workspaceId, deletedAt: null, type: "PAGE" } }),
    prisma.page.count({ where: { workspaceId, deletedAt: null, type: "DATABASE" } }),
    prisma.workspaceMember.count({ where: { workspaceId } }),
    prisma.asset.count({ where: { page: { workspaceId } } }),
  ]);
  return buildOnboardingChecklist(slug, { pages, databases, members, assets });
}

export default async function WorkspaceHome({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { user, workspace, access, scope } = await workspaceRequest(slug);
  // The "recently deleted" list names pages, so a guest only sees the trashed
  // pages in their scope — the same scope the trash page uses.
  const visiblePageIds = scope?.pageIds ?? null;

  const local = localMode();
  const guest = access.role === "GUEST";
  const [trash, checklist] = await Promise.all([
    getTrash(workspace.id, visiblePageIds, 6),
    local || guest ? null : onboarding(user.id, workspace.id, slug),
  ]);
  const locale = user.locale ?? "en";
  const hour = new Date().getHours();
  const greeting =
    hour < 12
      ? t(locale, "goodMorning")
      : hour < 18
        ? t(locale, "goodAfternoon")
        : t(locale, "goodEvening");

  const base = "/w/" + workspace.slug;
  return (
    <WorkspaceHomeView
      base={base}
      locale={locale}
      guest={guest}
      local={local}
      canCreate={canEditContent(access.role)}
      workspaceId={workspace.id}
      greeting={[greeting, user.name.trim().split(" ")[0]].filter(Boolean).join(locale.startsWith("zh") ? "，" : ", ")}
      gallery={<HomeGallery local={local} workspaceId={workspace.id} workspaceName={workspace.name} locale={locale} />}
    >
      {checklist && !checklist.complete && (
          <details className="home-details">
            <summary className="focus-ring">Get started with Jarvis <span>{checklist.done} of {checklist.total} done</span></summary>
            <div className="px-3 pb-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div
                  className="mt-3 h-1.5 w-52 overflow-hidden rounded-full bg-surface-2"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={checklist.total}
                  aria-valuenow={checklist.done}
                  aria-label="Onboarding progress"
                >
                  <div
                    className="h-full rounded-full bg-action"
                    style={{
                      width: `${checklist.total > 0 ? Math.round((checklist.done / checklist.total) * 100) : 0}%`,
                      transition: "width var(--dur-2) var(--ease-smooth)",
                    }}
                  />
                </div>
              </div>
              <form action={dismissOnboardingAction}>
                <button
                  type="submit"
                  className="focus-ring rounded-control px-2 py-1 text-xs text-muted hover:bg-surface-2"
                >
                  Dismiss
                </button>
              </form>
            </div>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {checklist.steps.map((step) => (
                <li key={step.id}>
                  <a
                    href={step.href}
                    className="flex items-start gap-2 rounded-control border border-border px-3 py-2 text-sm hover:bg-surface-2"
                  >
                    <span aria-hidden className={step.done ? "text-success" : "text-muted"}>
                      {step.done ? "✓" : "○"}
                    </span>
                    <span>
                      <span className={step.done ? "line-through text-muted" : "font-medium"}>
                        {step.title}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted">{step.description}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
            </div>
          </details>
        )}
        {trash.length > 0 && (
          <details className="home-details">
            <summary className="focus-ring">{t(locale, "recentlyDeleted")}</summary>
            <Link href={base + "/trash"} className="focus-ring block px-3 py-2 text-sm text-link">{t(locale, "trash")}</Link>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {trash.map((page) => (
                <li
                  key={page.id}
                  className="flex items-center gap-3 px-4 py-3 text-sm"
                >
                  <span aria-hidden><PageGlyph icon={page.icon} /></span>
                  <span className="flex-1 truncate">
                    {page.title || t(locale, "untitled")}
                  </span>
                  <span className="text-xs text-muted">
                    {page.deletedAt ? formatDate(page.deletedAt) : ""}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
    </WorkspaceHomeView>
  );
}
