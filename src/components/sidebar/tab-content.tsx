"use client";

import Link from "next/link";
import { useMemo } from "react";
import {
  createLucideIcon,
  Folder,
  BookOpen,
  Star,
  Briefcase,
  ListChecks,
  Pin,
  Zap,
  Pencil,
  Database,
  Inbox,
  Code,
  Palette,
  Coffee,
  SquarePen,
  Mic,
  CalendarRange,
  Bot,
  FileAudio,
  DatabaseZap,
  FileText,
  Trash2,
  LayoutTemplate,
  Settings,
  ChartNoAxesGantt,
  LockKeyhole,
  Files,
  Grid2x2,
  Sparkles,
  Link2Off,
  type LucideIcon,
} from "lucide-react";
import { PageGlyph } from "@/components/page-glyph";
import { useRecentVisits } from "@/components/workspace-pages";
import { viewHref } from "@/lib/database-navigation";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  BUILT_IN_TABS,
  type SidebarTab,
  type SidebarIcon,
} from "@/lib/sidebar-tabs";
import type { PageTreeNode } from "@/server/queries";
import { SidebarGroup, useSectionDisplay, ViewAll } from "./group-header";
import { useSidebarEditor } from "./sidebar-context";

const Home = createLucideIcon("SidebarHome", [
  ["path", {d:"M2.5 10q0-1.4 1.3-2.3l6.8-4.9q1.4-1 2.8 0l6.8 4.9q1.3.9 1.3 2.3v9a2 2 0 0 1-2 2h-4q-1 0-1-1v-6a1 1 0 0 0-1-1h-3a1 1 0 0 0-1 1v6q0 1-1 1h-4a2 2 0 0 1-2-2Z",key:"roof"}]
]);
const chatBubble = "M22 11.4c0 5-4.5 8.7-10 8.7q-1.6 0-3.4-.5c-1.7 1.6-4.2 2.1-6.2 2q2.3-2.1 2.5-4.3A7.8 7.8 0 0 1 2 11.4c0-5 4.4-8.8 10-8.8s10 3.8 10 8.8Z";
const MessageCircle = createLucideIcon("SidebarChat", [["path",{d:chatBubble,key:"bubble"}]]);
const MessageCirclePlus = createLucideIcon("SidebarNewChat", [
  ["path",{d:chatBubble,key:"bubble"}],
  ["path",{d:"M8 11.4h8m-4-4v8",key:"plus"}],
]);
const CalendarDays = createLucideIcon("SidebarCalendar", [
  ["rect",{x:"3.25",y:"3.25",width:"17.5",height:"17.5",rx:"2.8",key:"box"}],
  ["path",{d:"M3.5 8h17M7.4 12.5h.2m4.3 0h.2m4.3 0h.2m-9.2 4h.2m4.3 0h.2",key:"dates"}],
]);
const Library = createLucideIcon("SidebarLibrary", [
  ["path",{d:"M2.5 3.4h4.4v17.2H2.5zM7 3.4h4.4v17.2H7zM11.5 4l4.4-1.3 5.8 16.7-4.4 1.5Z",key:"books"}],
]);
const History = createLucideIcon("SidebarRecents", [
  ["path",{d:"M12 2.4A9.6 9.6 0 1 1 2.4 12v-.2M12 6.5V12H6.5M3 8.5a10 10 0 0 1 5.5-5.4",key:"dial"}],
]);
const Users=createLucideIcon("SidebarShared",[
  ["circle",{cx:"6.5",cy:"7.7",r:"2.9",key:"first"}],
  ["circle",{cx:"16.8",cy:"7.1",r:"3.6",key:"second"}],
  ["path",{d:"M7.6 19.6H2q-.8 0-.8-1c0-3.2 2.7-5.2 5.6-5.2q1 0 2 .4M10.5 18.3c0-3.3 2.8-5.4 6.2-5.4 3.6 0 6.2 2.2 6.2 5.4q0 1.3-1 1.3H11.5q-1 0-1-1.3Z",key:"members"}],
]);
export const ICONS: Record<SidebarIcon, LucideIcon> = {
  home: Home,
  chat: MessageCircle,
  meetings: CalendarDays,
  folder: Folder,
  book: BookOpen,
  star: Star,
  projects: Briefcase,
  tasks: ListChecks,
  pin: Pin,
  lightning: Zap,
  pencil: Pencil,
  database: Database,
  inbox: Inbox,
  code: Code,
  arts: Palette,
  coffee: Coffee,
};
export function tabName(tab: Pick<SidebarTab, "id" | "name">, locale: string) {
  return BUILT_IN_TABS.some((t) => t.id === tab.id && t.name === tab.name)
    ? desktopLabel(locale, tab.name)
    : tab.name;
}
const entries: Record<string, [string, LucideIcon, string?]> = {
  home: ["Home", Home, ""],
  tasks: ["My tasks", ListChecks, "/tasks"],
  projects: ["Projects", Briefcase, "/projects"],
  library: ["Library", Library, "/library"],
  skills: ["Skills", Sparkles, "/library?tab=skills"],
  templates: ["Templates", LayoutTemplate, "/templates"],
  settings: ["Settings", Settings, "/settings"],
  trash: ["Trash", Trash2, "/trash"],
  newPage: ["New page", SquarePen],
  newChat: ["New chat", MessageCirclePlus],
  newMeeting: ["New meeting note", Mic],
  meetings: ["Meetings", CalendarRange, "/meetings"],
  newDatabase: ["New database", DatabaseZap],
  chats: ["Chats", MessageCircle],
  pinnedChats: ["Pinned", Pin],
  agents: ["Agents", Bot],
  meetingNotes: ["Meeting Notes", FileAudio],
  agenda: ["Upcoming events", CalendarDays],
  favorites: ["Favorites", Star],
  teamspaces: ["Teamspaces", Users],
  private: ["Private", LockKeyhole],
  recents: ["Recents", History],
  subpages: ["Sub-pages", Files],
  homeLinks: ["Home shortcuts", Grid2x2],
};
export function sidebarItem(
  id: string,
  pages: Map<string, PageTreeNode>,
  slug: string,
  locale: string,
  threads?: { id: string; title: string }[],
  local = false,
) {
  const t = (text: string) => desktopLabel(locale, text);
  if (Object.hasOwn(entries, id)) {
    const [name, Icon, path] = local && id === "private" ? ["Pages", Files] as const : entries[id];
    return {
      label: t(name),
      glyph: <Icon size={16} />,
      href: path !== undefined ? "/w/" + slug + path : undefined,
      description: undefined,
      missing: false,
    };
  }
  const [, pageId, viewId] = id.split("/");
  if (id.startsWith("thread/")) {
    const thread = threads?.find((row) => row.id === pageId);
    return {
      label: thread?.title || t(thread ? "New chat" : "Unavailable"),
      missing: !thread,
      glyph: <MessageCircle size={16} />,
      description: undefined,
      href: undefined,
    };
  }
  const page = pages.get(pageId);
  if (id.startsWith("newPage/") && page)
    return {
      label: t("New page"),
      glyph: <SquarePen size={16} />,
      description: page.title || t("Untitled"),
      missing: false,
      href: undefined,
    };
  const view = viewId && page?.views?.find((v) => v.id === viewId);
  if (!page || (viewId && !view))
    return {
      label: t("Unavailable"),
      glyph: <Link2Off size={16} />,
      missing: true,
    };
  const title = page.title || t("Untitled");
  return {
    label: view ? view.name : title,
    glyph: view ? (
      <ChartNoAxesGantt size={16} />
    ) : (
      <PageGlyph icon={page.icon} type={page.type} />
    ),
    href: view ? viewHref(slug, pageId, view.id) : "/w/" + slug + "/" + page.id,
    description: view ? title : undefined,
    missing: false,
  };
}
export function SidebarShortcut({
  item,
  run,
  busy,
}: {
  item: string;
  run?: (id: string) => void;
  busy?: boolean;
}) {
  const { pages, workspace, locale, threads, local } = useSidebarEditor();
  const { contentPath, viewId } = useRecentVisits();
  const entry = sidebarItem(item, pages, workspace.slug, locale, threads, local);
  if (entry.missing) return null;
  const current =
    entry.href === contentPath ||
    (item.startsWith("view/") && entry.href === contentPath + "?v=" + viewId);
  const content = (
    <>
      {entry.glyph ?? <FileText size={16} />}
      <span className="truncate">{entry.label}</span>
      {entry.description && (
        <span className="ms-auto max-w-[38%] truncate text-xs text-muted">
          {entry.description}
        </span>
      )}
    </>
  );
  const cls = "sidebar-action focus-ring u-colors";
  return (
    <div className="shrink-0 px-2">
      {entry.href ? (
        <Link
          className={cls}
          prefetch={false}
          aria-current={current ? "page" : undefined}
          title={
            entry.description
              ? entry.description + " / " + entry.label
              : entry.label
          }
          href={entry.href}
        >
          {content}
        </Link>
      ) : (
        <button
          type="button"
          className={cls}
          disabled={busy}
          onClick={() => run?.(item)}
        >
          {content}
        </button>
      )}
    </div>
  );
}

export function SidebarReadingList({ recent }: { recent: boolean }) {
  const { pages, locale, workspace } = useSidebarEditor();
  const id = recent ? "recents" : "subpages";
  const { limit } = useSectionDisplay(id);
  const { visits, contentPath } = useRecentVisits();
  const pageId = contentPath.split("/").pop();
  const list = useMemo(
    () =>
      recent
        ? visits.map((visit) => visit.pageId).filter((id) => pages.has(id))
        : pageId && pages.has(pageId)
          ? [...pages.values()]
              .filter((p) => p.parentId === pageId)
              .map((p) => p.id)
          : [],
    [recent, visits, pages, pageId],
  );
  if (!list.length) return null;
  const href =
    "/w/" + workspace.slug + "/library?tab=" + (recent ? "recents" : "private");
  return (
    <SidebarGroup
      id={id}
      title={desktopLabel(locale, recent ? "Recents" : "Sub-pages")}
      href={href}
    >
      {list.slice(0, limit).map((key) => (
        <SidebarShortcut key={key} item={"page/" + key} />
      ))}
      {list.length > limit && <ViewAll href={href} />}
    </SidebarGroup>
  );
}
