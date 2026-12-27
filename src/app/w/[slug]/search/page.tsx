import { canPerformWorkspaceAction } from "@/lib/permissions";
import { searchScopeFor } from "@/lib/guest-access";
import { getTeamspaces } from "@/server/queries/workspaces";
import { workspaceRequest } from "@/server/workspace-request";
import { workspaceSearch } from "@/server/queries/workspace-search";
import { searchFilterSchema } from "@/server/queries/quick-find";
import { readSearch, searchHref, type SearchParams } from "@/lib/live-search";
import { t } from "@/lib/i18n";
import { LiveSearchInput } from "@/components/live-search-input";

export default async function SearchPage({
  params, searchParams,
}: { params: Promise<{ slug: string }>; searchParams: Promise<SearchParams> }) {
  const { slug } = await params;
  const { user, workspace, access, scope } = await workspaceRequest(slug);
  const locale = user.locale ?? "en";
  const { query, type, filters } = readSearch(await searchParams);
  const showCreators = canPerformWorkspaceAction(access.role, "viewMemberDirectory");
  if (!showCreators) filters.authors = [];
  const readable = await searchScopeFor(user.id, workspace.id, access.role);
  const [page, teams] = await Promise.all([
    workspaceSearch(workspace.id, query, readable, searchFilterSchema.parse(filters), type),
    getTeamspaces(workspace.id, scope?.teamspaceIds ?? null),
  ]);
  const path = "/w/" + workspace.slug + "/search";
  return (
    <div className="workspace-tool tool-search">
      <h1>{t(locale, "search")}</h1>
      <LiveSearchInput
        workspaceId={workspace.id} slug={workspace.slug} locale={locale}
        showCreators={showCreators} teamspaces={teams.map(({ id, name }) => ({ id, name }))}
        readable={readable ? [...readable] : null}
        initialQuery={query} type={type} filters={filters}
        initialHref={searchHref(path, query, type, filters)}
        initial={page.results} nextOffset={page.nextOffset}
      />
    </div>
  );
}
