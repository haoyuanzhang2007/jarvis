"use client";

import { getMeetingCreationOptions } from "@/components/meeting-preferences";

import { desktopLabel } from "@/lib/desktop-locale";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useRouter, usePathname } from "next/navigation";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import {
  Bookmark,
  Database,
  FileText,
  Inbox,
  LayoutTemplate,
  MessageSquarePlus,
  NotebookPen,
  PanelLeft,
  SquarePen,
  SlidersHorizontal,
} from "lucide-react";
import type { PageTreeNode } from "@/server/queries";
import {SidebarAgents} from "./sidebar/agents";
import { openChatTab } from "@/lib/chat-location";
import { SidebarChat, OPEN_CHAT_EVENT } from "@/components/sidebar-chat";
import {
  SidebarMeetings,
  type CalendarFeedView,
  type MeetingEventView,
} from "@/components/sidebar-meetings";
import { AppendCreatedPage } from "@/components/workspace-pages";
import { preloadEditor } from "@/components/editor/preload-editor";
import { createPageAction } from "@/server/actions/pages";
import { discussPageAction } from "@/server/actions/chat";
import { t } from "@/lib/i18n";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { WorkspaceDialog } from "@/components/workspace-dialog";
import { createBlockTemplateAction } from "@/server/actions/home-templates";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { SidebarTabStrip, SidebarFinish } from "@/components/sidebar/tab-strip";
import { SidebarViewRows } from "@/components/sidebar/view-links";
import { SidebarMeetingNotes } from "@/components/sidebar/meeting-links";
import { SidebarReadingList, SidebarShortcut } from "@/components/sidebar/tab-content";
import { SidebarSample, useSidebarEditor } from "@/components/sidebar/sidebar-context";
import dynamic from "next/dynamic";
import { formatShortcut } from "@/lib/keyboard-shortcuts";
import { useIsMac } from "@/lib/use-is-mac";
import { WorkspaceSwitcher } from "@/components/sidebar/workspace-switcher";
import { useFavoriteTasks } from "./device-preferences";
import { HomeQuickLinks, FavoritesList } from "@/components/sidebar/home-links";
import { PageTree } from "@/components/sidebar/page-tree";
import { SidebarFooter } from "@/components/sidebar/sidebar-footer";
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_STEP,
  SIDEBAR_STEP_LARGE,
  SIDEBAR_WIDTH_STORAGE_KEY,
  clampSidebarWidth,
  parseStoredSidebarWidth,
} from "@/lib/sidebar-layout";
import { ResizablePanel } from "@/components/ui/resizable-panel";
import { allowedInSidebar, replaceSidebarTab, visibleItems } from "@/lib/sidebar-tabs";

const SidebarTabEditor=dynamic(()=>import("@/components/sidebar/tab-editor").then(m=>m.SidebarTabEditor));

type SidebarProps = {
  onSetup?: () => void;
  workspace: {
    id: string;
    name: string;
    slug: string;
    icon: string | null;
    role: string;
  };
  workspaces: { id: string; name: string; slug: string; icon: string | null }[];
  tree: PageTreeNode[];
  teamspaces: { id: string; name: string; icon: string | null }[];
  favorites: { page: { id: string; title: string; icon: string | null } }[];
  user: { id?: string; name: string; email: string };
  unreadCount: number;
  inboxOpen?: boolean;
  onInbox?: () => void;
  preloadInbox?: () => void;
  locale: string;
  chatThreads: Parameters<typeof SidebarChat>[0]["threads"];
  meetingEvents: MeetingEventView[];
  calendarFeeds: CalendarFeedView[];
  projects: { id: string; name: string; icon: string | null }[];
  openTickets: number;
  onOpenQuickFind: () => void;
  preloadQuickFind?: () => void;
  onOpenPalette: () => void;
  onCloseMobile: () => void;
  preview: boolean;
  /** Keep navigation available when the rest of the sidebar becomes inert. */
  compactHost?: HTMLElement | null;
  onWidth?: (width: number) => void;
  onPreview?: (open: boolean) => void;
  /** Collapse the sidebar to nothing (desktop). Ctrl/Cmd+\ also toggles it. */
  onHideSidebar?: () => void;
};

export function Sidebar({
  onSetup,
  workspace,
  workspaces,
  tree,
  teamspaces,
  favorites,
  user,
  unreadCount,
  onInbox,
  preloadInbox,
  preloadQuickFind,
  inboxOpen,
  locale,
  chatThreads,
  meetingEvents,
  calendarFeeds,
  projects,
  openTickets,
  onOpenQuickFind,
  onHideSidebar,
  onOpenPalette,
  onCloseMobile,
  preview,
  compactHost,
  onWidth,
  onPreview,
}: SidebarProps) {
  const [taskFavorite, setTaskFavorite] = useFavoriteTasks(workspace.id, user.id);
  const router = useRouter();
  const openHome = useCallback(() => {
    onCloseMobile();
    const home = "/w/" + workspace.slug;
    if (window.location.pathname + window.location.search + window.location.hash === home) {
      document.querySelector(".home-page")?.closest("main")?.scrollTo({ top: 0 });
      return;
    }
    router.push(home);
  }, [onCloseMobile, router, workspace.slug]);
  const acceptPage = useContext(AppendCreatedPage);
  const [pending, startTransition] = useTransition();
  const [width, setWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(),
  );
  const [createOpen, setCreateOpen] = useState(false);
  const shelfPath = '/w/' + workspace.slug + '/shelf';
  const currentPath = usePathname();
  // Keep the backing database and its rows in the workspace map for peeks,
  // mentions and table views. Only omit its branch from the sidebar tree.
  const shelfId = useMemo(() => tree.find(page => page.isShelf)?.id, [tree]);
  const sidebarTree = useMemo(() => shelfId ? tree.filter(page =>
    page.id !== shelfId && page.parentId !== shelfId) : tree, [tree, shelfId]);
  const shelfActive = currentPath === shelfPath ||
    (!!shelfId && currentPath === '/w/' + workspace.slug + '/' + shelfId);
  const { local,layout,tab,sample,activate,edit,guest,busy,customize,customizing,cancel,storageKey }=useSidebarEditor();
  // Both the context-clicked row and the Customize button unmount on
  // entry. Give Escape and Tab a live target inside the editing surface.
  const editPanel = useRef<HTMLDivElement>(null);
  const customizeButton = useRef<HTMLButtonElement>(null);
  const wasCustomizing = useRef(false);
  useLayoutEffect(() => {
    if (customizing) editPanel.current?.focus({ preventScroll: true });
    else if (wasCustomizing.current && document.activeElement === document.body) {
      customizeButton.current?.focus({ preventScroll: true });
    }
    wasCustomizing.current = customizing;
  }, [customizing]);
  // The former :expanded list also contained every ancestor visited through
  // navigation. Only restore branches opened by the user in this workspace.
  const branchesKey = storageKey + ":open-branches";
  const [restoredKey, setRestoredKey] = useState<string>();
  useEffect(() => {
    let ids: string[] = [];
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(branchesKey) ?? "[]");
      if (Array.isArray(saved))
        ids = saved.filter((id): id is string => typeof id === "string").slice(0, 2000);
    } catch { /* Session storage unavailable. */ }
    setExpanded(new Set(ids));
    setRestoredKey(branchesKey);
  }, [branchesKey]);
  useEffect(() => {
    if (restoredKey !== branchesKey) return;
    try { sessionStorage.setItem(branchesKey, JSON.stringify([...expanded])); } catch { /* In-memory view. */ }
  }, [branchesKey, expanded, restoredKey]);
  const items=visibleItems(tab).filter(id=>allowedInSidebar(id,guest));

  // --- Sidebar width: restore + persist -----------------------------------
  // The drag/keyboard/reset behaviour itself lives in `ResizablePanel`; this
  // component only owns the persisted width and the storage round-trip.
  useEffect(() => {
    try {
      setWidth(parseStoredSidebarWidth(window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)));
    } catch {
      /* private mode / storage blocked: keep the default width */
    }
  }, []);

  useLayoutEffect(() => {
    onWidth?.(width);
  }, [onWidth, width]);

  const commitWidth = useCallback((value: number) => {
    const next = clampSidebarWidth(value);
    setWidth(next);
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(next));
    } catch {
      /* ignore storage failures */
    }
  }, []);

  // Platform-aware chord hints for the footer's "Quick find" affordances.
  const isMac = useIsMac();

  const discuss = (pageId: string) =>
    startTransition(async () => {
      const outcome = await safeAction(() => discussPageAction(pageId));
      const value = outcome.ok ? outcome.value : { error: outcome.error };
      if ("error" in value) {
        toast.error(value.error);
        return;
      }
      const chatTab=layout.tabs.find(t=>visibleItems(t).includes("chats"));
      if(chatTab)activate(chatTab.id);
      window.dispatchEvent(
        new CustomEvent(OPEN_CHAT_EVENT, { detail: { threadId: value.threadId } }),
      );
    });

  const addPage = (parentId: string | null, type: "PAGE" | "DATABASE") => {
    if (type === "PAGE") preloadEditor();
    startTransition(async () => {
      const outcome = await safeAction(() =>
        createPageAction({
          workspaceId: workspace.id, parentId, type,
          sourcePreset: type === "DATABASE" ? "empty" : undefined,
          returnTreeEntry: type === "PAGE" && !!acceptPage,
        }),
        { retries: 0 },
      );
      if (!outcome.ok) {
        toast.error(outcome.error);
        return;
      }
      const result = outcome.value;
      if ("ok" in result) {
        if (result.entry) await acceptPage?.(result.entry);
        router.push(`/w/${workspace.slug}/${result.id}`);
      } else {
        toast.error(result.error);
      }
    });
  };

  const meetingNote = () => startTransition(async () => {
    const outcome = await safeAction(() => createBlockTemplateAction({ workspaceId: workspace.id, templateId: "meeting", meeting: getMeetingCreationOptions(workspace.id) }));
    if (!outcome.ok) { toast.error(outcome.error); return; }
    if ("error" in outcome.value) { toast.error(outcome.value.error); return; }
    router.push('/w/' + workspace.slug + '/' + outcome.value.id);
  });

  const cap = (
      <div className="sidebar-cap">
        <button
          type="button" data-testid={compactHost ? "sidebar-show" : "sidebar-hide"}
          aria-expanded={!compactHost || preview}
          onMouseEnter={compactHost ? () => onPreview?.(true) : undefined}
          onMouseLeave={compactHost ? () => onPreview?.(false) : undefined}
          onClick={() => window.matchMedia("(max-width: 767px)").matches ? onCloseMobile() : onHideSidebar?.()}
          title={(compactHost ? t(locale, "showSidebar") : t(locale, "hideSidebar")) + " (" + formatShortcut("toggle-sidebar", { isMac }) + ")"}
          aria-label={compactHost ? t(locale, "showSidebar") : t(locale, "hideSidebar")}
          className="shell-icon focus-ring"
        >
          <PanelLeft />
        </button>
        <Link prefetch={false} href={"/w/" + workspace.slug + "/inbox"}
          onClick={event=>{
            if(!onInbox || event.button!==0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey)return;
            event.preventDefault();onInbox();
          }}
          aria-expanded={inboxOpen} data-inbox-trigger="" onPointerEnter={preloadInbox} title={t(locale, "inbox")} aria-label={t(locale, "inbox")} className="focus-ring shell-icon relative ms-auto">
          <Inbox />
          {unreadCount > 0 && <span className="absolute -end-1 top-0 rounded-full bg-danger px-1 text-3xs font-semibold text-danger-fg">{unreadCount > 99 ? "99+" : unreadCount}</span>}
        </Link>
        {workspace.role !== "GUEST" && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild id="sidebar-new">
              <button type="button" className="shell-icon focus-ring" aria-label={desktopLabel(locale, "New")} title={desktopLabel(locale, "New")} disabled={pending}><SquarePen /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              aria-labelledby="sidebar-new" align="end" className="w-56"
              onCloseAutoFocus={event => {
                // A fast creation can focus the title or editor before the menu finishes exiting.
                // Preserve that caret, while still restoring the trigger on Escape.
                if (document.activeElement?.matches("textarea, input, [contenteditable=true]")) {
                  event.preventDefault();
                }
              }}
            >
              <DropdownMenuItem onSelect={() => addPage(null, "PAGE")}>
                <FileText className="size-4" />{t(locale, "newPage")}
                <Kbd className="ms-auto">{formatShortcut("new-page", { isMac })}</Kbd>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT))}>
                <MessageSquarePlus className="size-4" />{desktopLabel(locale, "New AI chat")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={meetingNote}><NotebookPen className="size-4" />{desktopLabel(locale, "Meeting notes")}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => addPage(null, "DATABASE")}><Database className="size-4" />{t(locale, "newDatabase")}</DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={"/w/" + workspace.slug + "/templates"}><LayoutTemplate className="size-4" />{t(locale, "templates")}</Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
  );

  const renderItems=(items:string[])=>{
    const groupsTogether=items.includes("teamspaces")&&items.indexOf("private")===items.indexOf("teamspaces")+1;
    return items.map(item=>{
            if(item.startsWith("rows/"))return <SidebarViewRows key={item} item={item}/>;
            switch(item){
              case "homeLinks": return <HomeQuickLinks key={item} workspace={workspace} projects={projects}
                openTickets={openTickets} unreadCount={unreadCount} locale={locale}/>;
              case "favorites": return favorites.length>0 || taskFavorite ? <FavoritesList key={item} workspace={workspace} favorites={favorites} locale={locale} unpinTasks={taskFavorite ? () => setTaskFavorite(false) : undefined}/> : null;
              case "recents": case "subpages": return <SidebarReadingList key={item} recent={item==="recents"}/>;
              case "teamspaces": case "private": {
                if(item==="private" && groupsTogether)return null;
                if(item==="teamspaces"&&!groupsTogether&&!sidebarTree.some(p=>!p.parentId&&p.teamspaceId))return null;
                return <PageTree key={item} pageGroup={groupsTogether?"all":item} tree={sidebarTree} teamspaces={teamspaces}
                  projects={projects} workspace={workspace} locale={locale} expanded={expanded} setExpanded={setExpanded}
                  pending={pending} addPage={addPage} discuss={discuss} startTransition={startTransition}/>;
              }
              case "agents":return <SidebarAgents key={item}/>;
              case "chats":case "pinnedChats":return <SidebarChat key={item} pinned={item==="pinnedChats"} separatePins={items.includes("pinnedChats")} workspaceId={workspace.id} threads={chatThreads} locale={locale} role={workspace.role}/>;
              case "meetingNotes":return <SidebarMeetingNotes key={item} add={meetingNote}/>;
              case "agenda":return <SidebarMeetings key={item} workspaceId={workspace.id} slug={workspace.slug} events={meetingEvents}
                feeds={calendarFeeds} locale={locale} role={workspace.role}/>;
              default: return <SidebarShortcut key={item} item={item} busy={pending} run={key=>{
                if(key.startsWith("newPage/"))addPage(key.slice(8),"PAGE");
                if(key.startsWith("thread/"))window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT,{detail:{threadId:key.slice(7)}}));
                if(key==="newChat")openChatTab(undefined,true);
                if(key==="newPage"||key==="newDatabase")addPage(null,key==="newPage"?"PAGE":"DATABASE");
                if(key==="newMeeting")meetingNote();
              }}/>;
            }
          });
  };

  return (
    <ResizablePanel
      as="aside"
      testId="sidebar"
      width={width}
      defaultWidth={SIDEBAR_DEFAULT_WIDTH}
      min={SIDEBAR_MIN_WIDTH}
      max={SIDEBAR_MAX_WIDTH}
      step={SIDEBAR_STEP}
      largeStep={SIDEBAR_STEP_LARGE}
      onResize={setWidth}
      onResizeEnd={commitWidth}
      label={t(locale, "resizeSidebar")}
      handleTitle={t(locale, "resizePanelHint")}
      handleTestId="sidebar-resize"
      handleClassName="z-[var(--z-sidebar)]"
      className="sidebar-view flex shrink-0 flex-col bg-sidebar"
    >
      <div className="contents" onMouseOver={event=>{
        // A move from the portalled title-bar button to the floating tray
        // stays inside this React tree, so onMouseEnter alone misses it.
        if (compactHost && preview && event.currentTarget.contains(event.target as Node)) onPreview?.(true);
      }} onContextMenu={event=>{
        if(event.defaultPrevented||customizing||!event.currentTarget.contains(event.target as Node)
          ||(event.target as HTMLElement).closest("input,textarea,[contenteditable],[data-page-row]"))return;
        event.preventDefault();
        customize();
      }} onKeyDown={event=>{
        if(event.key==="Escape" && customizing && !event.defaultPrevented && event.currentTarget.contains(event.target as Node) && !document.querySelector('[role="dialog"][data-state="open"],[role="menu"][data-state="open"]')){
          event.preventDefault();event.stopPropagation();cancel();
        }
      }}>
      {sample && createPortal(<SidebarSample tab={sample.tab}>
        {renderItems(visibleItems(sample.tab).filter(id=>allowedInSidebar(id,guest)))}
      </SidebarSample>,sample.host)}
      {compactHost ? createPortal(cap, compactHost) : cap}
      <button type="button" onPointerEnter={preloadQuickFind} onFocus={preloadQuickFind}
        onClick={onOpenQuickFind} className="sidebar-search focus-ring u-colors">
        <span className="flex-1 truncate text-start">{locale === "en" ? "Search or ask" : locale.startsWith("zh") ? "搜索或提问" : t(locale, "search")}</span>
        <Kbd>{formatShortcut("search", { isMac })}</Kbd>
      </button>

      <SidebarTabStrip onHome={openHome} onReveal={compactHost ? onHideSidebar : undefined}/>
      <div id={"sidebar-panel-"+tab.id} key={tab.id+(customizing?"-editing":"")} role="tabpanel" aria-labelledby={"sidebar-tab-"+tab.id}
        ref={editPanel} data-sidebar-restored={restoredKey === branchesKey} tabIndex={customizing ? -1 : undefined}
        className="sidebar-panel scrollbar-thin outline-none">
        {customizing ? <SidebarTabEditor tab={tab} onChange={next=>edit(replaceSidebarTab(layout,next))}/>:
          <>
            {local && workspace.role === "OWNER" && tab.id === "home" && (
              <div className="shrink-0 px-2">
                <Link prefetch={false} href={shelfPath} className="sidebar-action focus-ring u-colors"
                  aria-current={shelfActive ? "page" : undefined}>
                  <Bookmark size={16}/><span>{locale.startsWith("zh") ? "收藏库" : "Saved"}</span>
                </Link>
              </div>
            )}
            {renderItems(items)}
          </>}
        {!customizing&&!items.length&&<button type="button" onClick={customize}
          className="focus-ring mx-3 mt-3 rounded-control border border-dashed border-border p-4 text-sm text-muted hover:bg-surface-2">
          {desktopLabel(locale,"Add shortcuts and sections")}
        </button>}
      </div>
      {customizing?<SidebarFinish/>:
        <div className="sidebar-customize mt-auto px-2 py-2">
          <button ref={customizeButton} type="button" onClick={customize} disabled={busy}
            className="focus-ring u-colors flex w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 text-sm font-medium text-[var(--workspace-hint)] hover:bg-surface-2 hover:text-fg">
            <SlidersHorizontal className="size-4" />
            {t(locale, "customizeSidebar")}
          </button>
        </div>}
      <div className="sidebar-footer flex shrink-0 items-center gap-0.5">
        <WorkspaceSwitcher workspace={workspace} workspaces={workspaces} user={user} locale={locale} onCreateWorkspace={() => setCreateOpen(true)} />
        <SidebarFooter
          onSetup={onSetup}
          tree={tree}
          locale={locale}
          workspace={workspace}
          projects={projects}
          openTickets={openTickets}
          unreadCount={unreadCount}
          onOpenQuickFind={onOpenQuickFind}
          onOpenPalette={onOpenPalette}
          quickFindHint={formatShortcut("search", { isMac })}
          startTransition={startTransition}
        />
      </div>

      <WorkspaceDialog
        open={createOpen}
        mode="create"
        locale={locale}
        onClose={() => setCreateOpen(false)}
      />

      </div>
    </ResizablePanel>
  );
}
