"use client";

import { desktopLabel } from "@/lib/desktop-locale";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowUp, CalendarDays, ChevronLeft, ChevronRight, Clock3, Database, FileText,
  FolderKanban, Home, Inbox, Library, ListChecks, MessageCircle, Plus, SquareCheck, MoreHorizontal, PanelsTopLeft,
} from "lucide-react";
import { JarvisMark } from "@/components/brand/jarvis-mark";
import { findChats } from "@/lib/chat-location";
import { useMeetingNote } from "@/components/meetings/use-meeting-note";
import { useDevicePreference, writePreference } from "@/components/device-preferences";
import { sanitizeHref } from "@/lib/validation";
import { t } from "@/lib/i18n";
import { preloadDatabase } from "@/components/database/database-surface";
import { preloadEditor } from "@/components/editor/preload-editor";
import { PageSymbol } from "@/components/page-symbol";
import { parsePageIcon, pageIconToCss } from "@/lib/page-icon";
import { formatObjectPosition } from "@/lib/cover-position";
import { coverCss } from "@/lib/page-cover";
import { decodeCover } from "@/components/page-title-model";
import { sendChatPrompt } from "@/components/topbar/chat-bridge";
import { useWorkspacePages, useRecentVisits } from "@/components/workspace-pages";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent,
  DropdownMenuLabel, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { PageTreeNode } from "@/server/queries";

function PageCard({ page, base, parent, locale }: {
  page: PageTreeNode;
  base: string;
  parent?: string;
  locale: string;
}) {
  const Icon = page.type === "DATABASE" ? Database : FileText;
  const preload = page.type === "DATABASE" ? preloadDatabase : preloadEditor;
  const icon = parsePageIcon(page.icon);
  const cover = decodeCover(page.coverUrl ?? null);
  return (
    <Link
      href={base + "/" + page.id}
      className="home-page-card focus-ring"
      prefetch={false}
      onPointerEnter={preload}
      onFocus={preload}
    >
      <div className="home-thumbnail" style={cover ? {
        backgroundImage: coverCss(cover.value),
        backgroundPosition: formatObjectPosition(cover.position),
      } : undefined} />
      <span className="home-page-icon" aria-hidden style={pageIconToCss(icon)}>
        {icon.kind === "emoji" ? icon.value : icon.kind === "symbol" ? <PageSymbol value={icon.value} /> : icon.kind === "none" ? <Icon /> : null}
      </span>
      <span className="home-page-title">{page.title || t(locale, "untitled")}</span>
      <span className="home-page-parent truncate">{parent || desktopLabel(locale, page.type === "DATABASE" ? "Database" : "Page")}</span>
    </Link>
  );
}

const widgets = { assistant: "Jarvis", recents: "Recently visited", agenda: "Upcoming events", links: "Quick links", templates: "Templates" };
type Widget = keyof typeof widgets;

export function WorkspaceHomeView({ greeting, base, workspaceId, guest, local, canCreate, locale, gallery, children }: {
  greeting: string;
  workspaceId: string;
  base: string;
  guest: boolean;
  local: boolean;
  canCreate: boolean;
  locale: string;
  gallery: ReactNode;
  children: ReactNode;
}) {
  const pages = useWorkspacePages();
  const { visits, meetings, openTickets } = useRecentVisits();
  const [draft, setDraft] = useState("");
  const { busy, openNote } = useMeetingNote(workspaceId);
  const [unsaved, setUnsaved] = useState<{ key: string; hidden: Widget[] }>();
  const [arrows, setArrows] = useState({ left: false, right: false });
  const row = useRef<HTMLDivElement>(null);
  const key = "latent:home:" + workspaceId;
  const pref = useDevicePreference(key);
  const hidden = useMemo<Widget[]>(() => {
    if (unsaved?.key === key) return unsaved.hidden;
    try {
      const values = JSON.parse(pref ?? "[]");
      return Array.isArray(values) ? values.filter(value => typeof value === "string" && Object.hasOwn(widgets, value)) : [];
    } catch { return []; }
  }, [key, pref, unsaved]);
  const recent = visits.flatMap(({ pageId }) => {
    const page = pages.get(pageId);
    return page ? [page] : [];
  });
  const items = (recent.length ? recent : Array.from(pages.values())).slice(0, 20);
  const updateEdges = () => {
    const element = row.current;
    if (!element) return;
    const left = element.scrollLeft > 2;
    const right = element.scrollLeft + element.clientWidth < element.scrollWidth - 2;
    setArrows(current => current.left === left && current.right === right ? current : { left, right });
  };
  useEffect(() => {
    if (!row.current) return;
    const observer = new ResizeObserver(updateEdges);
    observer.observe(row.current);
    updateEdges();
    return () => observer.disconnect();
  }, [items.length, hidden]);
  const changeWidget = (id: Widget) => {
    const next = hidden.includes(id) ? hidden.filter(item => item !== id) : [...hidden, id];
    setUnsaved(writePreference(key, JSON.stringify(next)) ? undefined : { key, hidden: next });
  };
  const scrollCards = (direction: number) => {
    const list = row.current;
    if (!list) return;
    const step = list.firstElementChild?.getBoundingClientRect().width;
    const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0;
    list.scrollBy({ left: direction * (step ? step + gap : list.clientWidth) * 2 });
  };
  const ask = () => {
    sendChatPrompt(draft.trim());
    setDraft("");
  };

  return (
    <div className="home-page">
      <header className="workspace-page-bar">
        <Home aria-hidden />{t(locale, "home")}
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="shell-icon focus-ring" aria-label={desktopLabel(locale, "Customize home")}><MoreHorizontal /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-56" align="end">
            <DropdownMenuLabel>{desktopLabel(locale, "Show on Home")}</DropdownMenuLabel>
            {(Object.keys(widgets) as Widget[]).filter(id => !guest || id === "recents").map(id => (
              <DropdownMenuCheckboxItem key={id} checked={!hidden.includes(id)}
                onSelect={event => event.preventDefault()} onCheckedChange={() => changeWidget(id)}>
                {desktopLabel(locale, widgets[id])}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="home-content">
        <h1>{greeting}</h1>
        {!guest && !hidden.includes("assistant") && (
          <form className="home-ask" onSubmit={event => { event.preventDefault(); ask(); }}>
            <JarvisMark small className="size-5" />
            <input
              value={draft} onChange={event => setDraft(event.target.value)} aria-label={desktopLabel(locale, "Ask Jarvis")}
              placeholder={desktopLabel(locale, "Ask Jarvis anything…")} maxLength={4000}
              onKeyDown={event => { if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault(); }}
            />
            <button type="submit" title={desktopLabel(locale, "Open in AI chat")} aria-label={desktopLabel(locale, "Open in AI chat")} className="assistant-send focus-ring">
              <ArrowUp className="size-4" />
            </button>
          </form>
        )}
        {items.length > 0 && !hidden.includes("recents") && (
          <section className="home-section">
            <h2><Clock3 />{recent.length ? desktopLabel(locale, "Recently visited") : t(locale, "pages")}
              {(arrows.left || arrows.right) && <span className="ms-auto flex">
                <button type="button" aria-label={desktopLabel(locale, "Previous pages")} disabled={!arrows.left} className="shell-icon focus-ring"
                  onClick={() => scrollCards(-1)}><ChevronLeft /></button>
                <button type="button" aria-label={desktopLabel(locale, "More pages")} disabled={!arrows.right} className="shell-icon focus-ring"
                  onClick={() => scrollCards(1)}><ChevronRight /></button>
              </span>}
            </h2>
            <div className="home-recent" ref={row} onScroll={updateEdges}>
              {items.map(page => (
                <PageCard key={page.id} page={page} base={base} locale={locale}
                  parent={page.parentId ? pages.get(page.parentId)?.title : undefined} />
              ))}
            </div>
          </section>
        )}
        {!guest && !hidden.includes("agenda") && meetings.length > 0 && (
          <section className="home-section">
            <h2><CalendarDays /><Link prefetch={local ? false : null} href={base + "/meetings"} className="focus-ring">{desktopLabel(locale, "Upcoming events")}</Link></h2>
            {meetings.slice(0, 4).map(meeting => {
              const url = sanitizeHref(meeting.url);
              const note = meeting.notesPageId && pages.has(meeting.notesPageId) ? meeting.notesPageId : null;
              return (
                <div className="home-event" key={meeting.id}>
                  {note ? <Link prefetch={local ? false : null} className="focus-ring truncate" href={base + "/" + note}>{meeting.title}</Link> :
                    url ? <a href={url} target="_blank" rel="noopener noreferrer" className="focus-ring truncate">{meeting.title}</a> :
                    <Link prefetch={local ? false : null} href={base + "/meetings"} className="focus-ring truncate">{meeting.title}</Link>}
                  <time suppressHydrationWarning dateTime={new Date(meeting.start).toISOString()}>{new Date(meeting.start).toLocaleString(locale, {
                    day: "numeric", month: "short", ...(meeting.allDay ? {} : { hour: "numeric", minute: "2-digit" }),
                  })}</time>
                  {local && (note ? (
                    <Link prefetch={local ? false : null} className="home-note focus-ring" href={base + "/" + note} aria-label={desktopLabel(locale, "Open notes") + " · " + meeting.title}>
                      <FileText />{desktopLabel(locale, "Open notes")}
                    </Link>
                  ) : canCreate && (
                    <button className="home-note focus-ring" type="button" disabled={busy} onClick={() => openNote(meeting.id)}
                      aria-label={t(locale, "createMeetingNotesFor") + " " + meeting.title}>
                      <Plus />{desktopLabel(locale, "Meeting notes")}
                    </button>
                  ))}
                </div>
              );
            })}
          </section>
        )}
        {!guest && !hidden.includes("links") && (
          <section className="home-section">
            <h2><PanelsTopLeft />{desktopLabel(locale, "Quick links")}</h2>
            <div className="home-quick">
              <Link prefetch={local ? false : null} href={base + "/inbox"} className="focus-ring"><Inbox />{desktopLabel(locale, "Inbox")}</Link>
              <Link prefetch={local ? false : null} href={base + "/tasks"} className="focus-ring"><SquareCheck />{desktopLabel(locale, "My tasks")}</Link>
              {local ? <>
                <Link prefetch={local ? false : null} href={base + "/meetings"} className="focus-ring"><CalendarDays />{desktopLabel(locale, "Meetings")}</Link>
                <button type="button" onClick={() => findChats()} className="focus-ring"><MessageCircle />{desktopLabel(locale, "Chat history")}</button>
              </> : <>
              <Link prefetch={local ? false : null} href={base + "/tickets"} className="focus-ring"><ListChecks />{desktopLabel(locale, "Open tickets")}<span>{openTickets}</span></Link>
              <Link prefetch={local ? false : null} href={base + "/projects"} className="focus-ring"><FolderKanban />{desktopLabel(locale, "Projects")}</Link>
              </>}
              <Link prefetch={local ? false : null} href={base + "/library"} className="focus-ring"><Library />{desktopLabel(locale, "Library")}</Link>
            </div>
          </section>
        )}
        {!guest && !hidden.includes("templates") && gallery}
        {children}
      </div>
    </div>
  );
}

