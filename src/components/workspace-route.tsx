import Link from "next/link";
import {
  Bookmark, ChartNoAxesCombined, FileAudio, CalendarRange, CircleDashed, Folder, History, Home, Inbox, LayoutTemplate, Library,
  Search, Settings, SquareCheck, Trash2, type LucideIcon,
} from "lucide-react";
import { t } from "@/lib/i18n";

export function workspaceRoute(segment: string, locale: string) {
  const routes: Record<string, [LucideIcon, string]> = {
    inbox: [Inbox, t(locale, "inbox")],
    trash: [Trash2, t(locale, "trash")],
    shelf: [Bookmark, locale.startsWith("zh") ? "收藏库" : "Saved"],
    library: [Library, t(locale, "library")],
    insights:[ChartNoAxesCombined,locale.startsWith("zh")?"洞察":"Insights"],
    meetings: [FileAudio, locale.startsWith("zh") ? "会议" : "Meetings"],
    templates: [LayoutTemplate, t(locale, "templates")],
    settings: [Settings, t(locale, "settings")],
    search: [Search, t(locale, "search")],
    audit: [History, "Audit log"],
    projects: [Folder, t(locale, "projectsHeading")],
    cycles: [CircleDashed, t(locale, "cycles")],
    tasks: [SquareCheck, locale.startsWith("zh") ? "我的任务" : "My tasks"],
    tickets: [SquareCheck, t(locale, "tickets")],
    roadmap: [CalendarRange, "Roadmap"],
  };
  const [icon, title] = routes[segment] ?? [Home, t(locale, "home")];
  return { icon, title, utility: !!routes[segment] && !["shelf","settings","meetings","library","insights","tasks"].includes(segment) };
}

export function WorkspaceRouteBar({ segment, slug, name, locale, onSearch }: {
  segment: string;
  slug: string;
  name: string;
  locale: string;
  onSearch: () => void;
}) {
  const { icon: Icon, title } = workspaceRoute(segment, locale);
  const root = "/w/" + slug;
  return (
    <header className="workspace-page-bar route-bar">
      <Link href={root} className="route-crumb focus-ring truncate">{name}</Link>
      <span aria-hidden className="text-muted">/</span>
      <Icon aria-hidden />
      <span className="truncate">{title}</span>
      <div className="ms-auto flex items-center gap-1">
        {segment === "inbox" && (
          <Link href={root + "/settings/notifications"} aria-label="Notification settings" className="shell-icon focus-ring">
            <Settings />
          </Link>
        )}
        <button type="button" className="shell-icon focus-ring" aria-label={t(locale, "quickFind")} onClick={onSearch}>
          <Search />
        </button>
      </div>
    </header>
  );
}
