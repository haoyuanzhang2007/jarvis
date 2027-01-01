"use client";

import { prepareRootCovers } from "@/lib/cover-preview";
import { desktopLabel } from "@/lib/desktop-locale";
import { useTabStrip, TabListMenu } from "./tab-strip";
import { assistantHref,assistantPage,assistantTabId,assistantTabs,OPEN_CHAT_TAB,FIND_CHATS,chatScope,type ChatScope,type AssistantPage } from "@/lib/chat-location";
import { openDocumentWindow, useDocumentTabs } from "./use-document-tabs";
import { ActiveDocument, RowDock } from "./split-pane";
import { DocumentPeek } from "./document-peek";
import { DocumentTab, TabGroupChip } from "@/components/document-tab";
import { landingPageKey } from "@/lib/workspace-tabs";
import { HIGH_CONTRAST_KEY, readPreference, writePreference } from "./device-preferences";
import { useAutoHideTabs } from "./auto-hide-tabs";
import { getTabPreferences } from "./tab-preferences";
import { adjacentTab, tabLocation, lastActivePage } from "@/lib/workspace-tabs";
import { useFlipList } from "@/lib/layout-shift";

import {
  Fragment,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useRef,
  startTransition,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { usePathname, useRouter, useSearchParams, useSelectedLayoutSegments } from "next/navigation";
import { WorkspaceRouteBar, workspaceRoute } from "@/components/workspace-route";
import { Menu, Plus, Search, X } from "lucide-react";
import { AppendCreatedPage, ConfirmedPageTitle, VisitHistory, WorkspacePages } from "@/components/workspace-pages";
import { NavHistory } from "@/components/nav-history";
import { SidebarProvider } from "@/components/sidebar/sidebar-context";
import type { SidebarSnapshot } from "@/lib/sidebar-tabs";
import { LocalNotices,useNoticePrefs } from "./desktop-notices";
import { useInboxToggle } from "./inbox-toggle";
import { Sidebar } from "@/components/sidebar";
import { OPEN_CHAT_EVENT } from "@/components/sidebar-chat";
import { useAgentAttachments } from "@/components/use-agent-attachments";
import { AgentAvailable } from "@/components/agent-available";
import { lazyClient } from "@/components/ui/lazy-client";
import { AgentIdentity } from "./agent-profile-context";
import { DEFAULT_PROFILE,type AgentProfile } from "@/lib/agent-profile";
import type {EditorRequest} from "./editor/skill-commands";
import { SkillProvider } from "./skill-context";
import type {AgentSkill} from "@/lib/agent-skills";
import { LocalAutofill } from "./local-autofill";
import { ChatDock } from "@/components/chat-dock";
import { FOCUS_DISCUSSIONS } from "@/lib/discussions";
import type {AgentCard} from "@/lib/custom-agent";
import {CustomAgents} from "./custom-agents-context";
import { ReplyMotionProvider } from "./brand/reply-motion";
import { ChatFab } from "@/components/chat-fab";
import type { PanelThread } from "@/components/chat-panel";
import type { ChatModelInfo } from "@/lib/chat-model";
import type { CalendarFeedView, MeetingEventView } from "@/components/sidebar-meetings";
import { openSelectedLink } from "@/lib/editor-events";
import WorkspaceLoading from "./workspace-loading";
import { RouteProgress } from "@/components/ui/route-progress";
import { safeAction } from "@/lib/actions-client";
import { useDesktopTitlebar } from "./desktop-titlebar";
import { isTauri } from "@tauri-apps/api/core";
import { COMMAND_SETTINGS, commandChoice } from "@/lib/command-search";
import { invokeShell, isDesktop, listenShell } from "@/lib/runtime-mode";
import { shellWindowEvent, type ShellMenuEvent } from "@/lib/shell-events";
import { toast } from "sonner";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";
import { finishDesktopLaunch } from "@/components/desktop-launch";
import { preloadDesktopSettings } from "@/components/preload-desktop-settings";
import { preloadEditor } from "@/components/editor/preload-editor";
import { createPageAction } from "@/server/actions/pages";
import { unpackWorkspaceIndex, type WorkspaceIndex } from "@/lib/workspace-index";

import { SIDEBAR_HIDDEN_STORAGE_KEY } from "@/lib/sidebar-layout";
import { DUR } from "@/lib/design-tokens";

const ChatPanel = lazyClient(() => import("./chat-panel").then(module => module.ChatPanel),
  () => <div role="status" aria-busy className="notion-skeleton mx-5 my-4 h-8 rounded" />,
);

function preloadChatPanel() {
  void ChatPanel.preload();
}

// Keep the initial shell streamable. For a different route, let the router
// transition retain the current document until the next one can commit.
// Reusing an already revealed boundary here can strand a cold WebKit
// navigation even after all its modules have loaded. Keying a new boundary
// on every click instead would flash a skeleton and delay the next paint.
function WorkspaceContent({ routeKey, children }: {
  routeKey: string;
  children: React.ReactNode;
}) {
  const [firstRoute, setFirstRoute] = useState<string | null>(routeKey);
  if (routeKey !== firstRoute) {
    // Retire the initial fallback on the first navigation. Re-creating it
    // when returning to the landing page can show a skeleton and put a
    // warm document behind React's Suspense reveal delay again.
    if (firstRoute !== null) setFirstRoute(null);
    return children;
  }
  return <Suspense fallback={<WorkspaceLoading />}>{children}</Suspense>;
}

// Mount dialogs on demand. Keep Radix alive through its exit motion and
// close-focus callback, then stop computing matches on unrelated updates.
function DeferredDialog({open, children}: { open: boolean; children: React.ReactNode }) {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
    } else if (mounted) {
      const timer = window.setTimeout(() => setMounted(false), DUR.slower);
      return () => window.clearTimeout(timer);
    }
  }, [open, mounted]);
  return open || mounted ? children : null;
}

const LocalGuide = lazyClient(() => import("./local-guide/guide").then(module => module.LocalGuide));
const QuickFind = lazyClient(() => import("./quick-find").then(module => module.QuickFind));
const CommandPalette = lazyClient(() => import("./command-palette").then(module => module.CommandPalette));
const ShortcutsDialog = lazyClient(() => import("./shortcuts-dialog").then(module => module.ShortcutsDialog));
const AboutDialog = lazyClient(() => import("./about-dialog").then(module => module.AboutDialog));
const DiagnosticsDialog = lazyClient(() => import("./diagnostics-dialog").then(module => module.DiagnosticsDialog));

const InboxPanel = lazyClient(()=>import("./inbox-panel").then(m=>m.InboxPanel),
  ()=><aside className="desktop-inbox" aria-busy="true"><div className="notion-skeleton m-4 h-6 rounded"/></aside>);
const AgentWork=lazyClient(()=>import("./agent-work").then(m=>m.AgentWork));
const CustomAgentSettings=lazyClient(()=>import("./custom-agent-settings").then(m=>m.CustomAgentSettings));
const NO_AGENTS:AgentCard[]=[];
const Personalize = lazyClient(()=>import("./agent-personalization").then(m=>m.AgentPersonalization));
export function WorkspaceShell({
  local=false,
  initialGuide=null,
  canSyncOneDrive=false,
  sidebar,
  agentProfile,
  agentSkills,agents=NO_AGENTS,
  workspace,
  workspaces,
  tree: pageIndex,
  searchablePageIds,
  teamspaces,
  chatThreads,
  meetingEvents,
  calendarFeeds,
  projects,
  openTickets,
  aiModel,
  chatModel,
  favorites,
  user,
  unreadCount,
  locale,
  panels,
  children,
}: {
  workspace: {
    id: string;
    name: string;
    slug: string;
    icon: string | null;
    role: string;
  };
  workspaces: { id: string; name: string; slug: string; icon: string | null }[];
  tree: WorkspaceIndex;
  searchablePageIds?: string[];
  teamspaces: { id: string; name: string; icon: string | null }[];
  chatThreads: PanelThread[];
  agentProfile?: AgentProfile;
  local?:boolean;
  initialGuide?:import("@/lib/local-guide").GuideStep | null;
  canSyncOneDrive?:boolean;
  sidebar?: SidebarSnapshot;
  agentSkills?: AgentSkill[];agents?:AgentCard[];
  aiModel: string;
  /** Effective AI configuration + who may change it: drives the composer picker. */
  chatModel: ChatModelInfo;
  meetingEvents: MeetingEventView[];
  calendarFeeds: CalendarFeedView[];
  projects: { id: string; name: string; icon: string | null }[];
  openTickets: number;
  favorites: { page: { id: string; title: string; icon: string | null } }[];
  user: { id?:string; name: string; email: string };
  unreadCount: number;
  locale: string;
  children: React.ReactNode;
  panels?: React.ReactNode;
}) {
  const serverTree = useMemo(() => unpackWorkspaceIndex(pageIndex), [pageIndex]);
  // Retain only confirmed additions for this snapshot. A new layout (including
  // rename, trash or workspace change) is authoritative and replaces them.
  const [additions, setAdditions] = useState<{ base: typeof serverTree; pages: typeof serverTree } | null>(null);
  if (additions && additions.base !== serverTree) setAdditions(null);
  const appendPage = useCallback(async (page: (typeof serverTree)[number]) => {
    // The action result resolves just before Next releases its action queue.
    // Navigating in that microtask interrupts the action and triggers a second
    // read of the full layout. Publish the confirmed row with the next push.
    await new Promise<void>(resolve => window.setTimeout(resolve, 0));
    startTransition(() => setAdditions(previous => ({
      base: serverTree,
      pages: [...(previous?.base === serverTree ? previous.pages : []), page],
    })));
  }, [serverTree]);
  // Publish only acknowledged renames while the user is still typing.
  // Keep the active document mounted, including its IME and native undo.
  const [renames, setRenames] = useState<{ base: typeof serverTree; names: Map<string, string> } | null>(null);
  if (renames && renames.base !== serverTree) setRenames(null);
  const confirmTitle = useCallback((id: string, title: string) => {
    setRenames(previous => ({
      base: serverTree,
      names: new Map(previous?.base === serverTree ? previous.names : undefined).set(id, title),
    }));
  }, [serverTree]);
  const names = renames?.base === serverTree ? renames.names : null;
  const tree = useMemo(() => {
    const pages = additions?.base === serverTree ? [...serverTree, ...additions.pages] : serverTree;
    return names ? pages.map(page => {
      const title = names.get(page.id);
      return title && title !== page.title ? { ...page, title } : page;
    }) : pages;
  }, [serverTree, additions, names]);
  const visibleFavorites = useMemo(() => names ? favorites.map(item => {
    const title = names.get(item.page.id);
    return title ? { ...item, page: { ...item.page, title } } : item;
  }) : favorites, [favorites, names]);
  const acceptPage = local && workspace.role === "OWNER" ? appendPage : null;
  const [nativeDesktop, setNativeDesktop] = useState(false);
  const [nativeBar, setNativeBar] = useState(false);
  useLayoutEffect(() => {
    // A standalone browser may visit the desktop server, but only the actual
    // Mac webview needs room for the system traffic lights and drag handle.
    setNativeDesktop(isTauri() && /^(Mac|Win)/i.test(navigator.platform));
    setNativeBar(isTauri() && /Mac/.test(navigator.platform));
  }, []);
  useDesktopTitlebar(nativeBar);
  const [quickOpen, setQuickOpen] = useState(false);
  const [openingTab, setOpeningTab] = useState(false);
  const [findChats,setFindChats]=useState<ChatScope|null>(null);
  useEffect(()=>{
    if(workspace.role==="GUEST")return;
    function find(e:Event){setFindChats(chatScope((e as CustomEvent).detail));setQuickOpen(true)}
    window.addEventListener(FIND_CHATS,find);
    return ()=>window.removeEventListener(FIND_CHATS,find);
  },[workspace.role]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const mobileTrigger = useRef<HTMLButtonElement>(null);
  const [chatOverlay, setChatOverlay] = useState(false);
  const [peek, setPeek] = useState<"closed" | "open" | "leaving">("closed");
  const preview = peek === "open";
  const [compact, setCompact] = useState(false);
  const skipPeekUntil = useRef(0);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);
  // A real pixel width lets WebKit interpolate even when the sidebar was a
  // fixed preview. Resizing updates only the measuring element, not the tree.
  const setSidebarWidth = useCallback((width: number) => {
    sidebarRef.current?.style.setProperty("--sidebar-width", width + "px");
  }, []);
  const [compactHost, setCompactHost] = useState<HTMLDivElement | null>(null);
  const previewSidebar = useCallback((show: boolean) => {
    if (show && performance.now() < skipPeekUntil.current) return;
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = null;
    if (show && sidebarRef.current?.dataset.preview === "true") return;
    peekTimer.current = setTimeout(() => {
      peekTimer.current = null;
      if (!show && (sidebarRef.current?.matches(":hover") || document.querySelector('[role="menu"],[role="dialog"]'))) return;
      setPeek(current => show ? "open" : current === "open" ? "leaving" : current);
    }, show ? 150 : 280);
  }, []);
  const dismissPreview = useCallback(() => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    setPeek(current => current === "open" ? "leaving" : current);
    setSidebarOpen(false);
  }, []);
  // Desktop collapse for the sidebar (Ctrl/Cmd+\, the sidebar's own button and
  // the palette action). Persisted so the choice survives a reload.
  const [sidebarHidden, setSidebarHidden] = useState(false);
  // True from the moment the resize handle is grabbed until the pointer is
  // released, so the sidebar resizes 1:1 with no transition (design system §6).
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [customAgent,editAgent]=useState<{id?:string;duplicate?:boolean;schedule?:string;preset?:number}>();
  const [dockAgent,setDockAgent]=useState<string>();
  const agentDirectory=useMemo(()=>({agents,
    preset:agentProfile?(preset:number)=>editAgent({preset}):undefined,
    schedule:agentProfile?(id?:string,rule="new")=>editAgent({id,schedule:rule}):undefined,
    edit:agentProfile?(id?:string,duplicate?:boolean)=>editAgent({id,duplicate}):undefined}),
    [agentProfile,agents]);
  const [agentSettings,setAgentSettings]=useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const attachments = useAgentAttachments(workspace.id, nativeDesktop, chatModel.provider === "codex", locale, setChatOpen);
  const [chatSkill,setChatSkill]=useState<string>();
  const [chatMode, setChatMode] = useState<"suggest">();
  const [chatDraft, setChatDraft] = useState("");
  const [editorRequest,setEditorRequest]=useState<EditorRequest>();
  const launchSkill=useCallback((request:EditorRequest)=>{
    setChatOpen(true);
    setEditorRequest(request);
  },[]);
  const [chatThreadId, setChatThreadId] = useState<string | null>(null);
  // Desktop-only surfaces the native menu opens (Help → Keyboard shortcuts,
  // Help → About, Data → Diagnostics…). They are ordinary dialogs, so the
  // browser can open them too once something dispatches the same window event.
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const canSetup = local && workspace.role === "OWNER";
  // A detached page, settings deep link or restored document should open
  // directly. Keep a manual replay independent of the saved first-run cursor.
  const [guide, setGuide] = useState<{ id: string; first: typeof initialGuide } | null>(
    () => canSetup && initialGuide && pathname === "/w/" + workspace.slug
      ? { id: workspace.id, first: initialGuide } : null,
  );
  const guideOpen = canSetup && guide?.id === workspace.id;

  const launched = useRef(false);
  // On desktop, prepare the editor after Home paints. This warms the shared
  // code only, without reading any page or racing the initial render.
  useEffect(() => {
    if (!nativeDesktop || guideOpen || pathname !== "/w/" + workspace.slug) return;
    // WebKit may lack requestIdleCallback. A fixed fallback delay let the
    // first click race the editor bundle even after the cards were usable.
    preloadEditor();
  }, [nativeDesktop, guideOpen, pathname, workspace.slug]);
  useEffect(() => {
    if (!local || workspace.role !== "OWNER" || !isDesktop() || guideOpen ||
        pathname !== "/w/" + workspace.slug) return;
    return prepareRootCovers(serverTree);
  }, [local, workspace.role, workspace.slug, guideOpen, pathname, serverTree]);
  const [notices]=useNoticePrefs(workspace.id);
  useEffect(() => {
    if (!nativeDesktop || !local || guideOpen || launched.current) return;
    // A reload only needs the modules. Reserve route prefetching for the
    // initial launch so an outgoing page never starts a queued navigation.
    const dispose = () => {
      window.clearTimeout(id);
      window.removeEventListener("beforeunload", dispose);
      window.removeEventListener("pagehide", dispose);
    };
    const id = window.setTimeout(() => {
      dispose();
      void preloadDesktopSettings();
    }, 500);
    window.addEventListener("beforeunload", dispose);
    window.addEventListener("pagehide", dispose);
    return dispose;
  }, [nativeDesktop, local, guideOpen]);
  const inbox=useInboxToggle(workspace.id,user.id,pathname,unreadCount);
  const inboxPage = local && pathname === "/w/" + workspace.slug + "/inbox";
  // Derive the document exclusively from the primary route. The address
  // changes for panel subpages, even when the editor stays exactly where it was.
  const pageSegments = useSelectedLayoutSegments();
  const contentPath = ["/w/" + workspace.slug, ...pageSegments].join("/");
  // A parallel slot can start with Next's internal "(slot)" segment. The
  // intercepted route, if present, follows it. A catch-all is not an overlay.
  const panelSegment = useSelectedLayoutSegments("panels").find(segment => segment.startsWith("(.)"));
  const overlay = !!panelSegment;

  /** id → node, so a tab can show its title/icon and only live pages stay open. */
  const pagesById = useMemo(
    () => new Map(tree.map((node) => [node.id, node])),
    [tree],
  );

  const searchablePages = useMemo(() => {
    if (!searchablePageIds) return tree;
    const readable = new Set(searchablePageIds);
    return tree.filter(page => readable.has(page.id));
  }, [tree, searchablePageIds]);

  /** The page open in a bare `/w/<slug>/<pageId>` URL, else null. */
  const pagePrefix = `/w/${workspace.slug}/`;
  const activePageId =
    contentPath.startsWith(pagePrefix) &&
    !contentPath.slice(pagePrefix.length).includes("/")
      ? contentPath.slice(pagePrefix.length)
      : null;

  const pageId = activePageId && pagesById.has(activePageId) ? activePageId : null;
  const route = contentPath.slice(pagePrefix.length).split("/")[0];
  const routeKey = route === "settings" ? "settings" : contentPath;
  const { icon: RouteIcon, title: routeTitle, utility } = workspaceRoute(route, locale);
  // An intercepted side peek keeps the primary tab and its scroll position.
  // Collapsing the rail here never overwrites the user's pinned preference.
  const sidePage = panelSegment === "(.)peek" ? pagesById.get(pathname.split("/").at(-1) ?? "") : undefined;
  const sidePageId = sidePage?.id;
  const samePane = !!sidePage && sidePage.id === pageId && sidePage.type === "PAGE";
  const [rowDocked, setRowDocked] = useState(false);
  const split = !!sidePage || rowDocked;
  const [peekSidebar, setPeekSidebar] = useState(false);
  const [leftSelected, setLeftSelected] = useState(false);
  useEffect(() => {
    if (!split) setPeekSidebar(false);
    setLeftSelected(false);
  }, [sidePageId, split]);
  const inSide = !!sidePage && !leftSelected && !samePane;
  const selectedPageId = inSide ? sidePage.id : pageId;
  const workspaceRef = useAutoHideTabs(selectedPageId, quickOpen || paletteOpen || (overlay && !sidePage));
  const collapsed = !compact && (split ? !peekSidebar : sidebarHidden);
  const openInPeek = useCallback((id: string, viewId?: string) => {
    const target = pagesById.get(id);
    if (!target) return;
    const params = new URLSearchParams();
    const primary = searchParams.get("v");
    if (primary && pageId && pagesById.get(pageId)?.views?.some(v => v.id === primary)) params.set("v", primary);
    if (viewId && target.views?.some(v => v.id === viewId)) params.set("pv", viewId);
    const href = pagePrefix + "peek/" + encodeURIComponent(id) + (params.size ? "?" + params.toString() : "");
    dismissPreview();
    setLeftSelected(false);
    if (sidePage) router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }, [router, pageId, sidePage, pagesById, pagePrefix, searchParams, dismissPreview]);
  const visibleSidebar = compact ? sidebarOpen : !collapsed || preview;

  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const measure = () => setCompact(media.matches);
    measure();
    media.addEventListener("change", measure);
    return () => {
      if (peekTimer.current) clearTimeout(peekTimer.current);
      media.removeEventListener("change", measure);
    };
  }, []);
  useEffect(dismissPreview, [pathname, dismissPreview]);
  useEffect(() => {
    if (!compact) {
      setSidebarOpen(false);
      return;
    }
    if (!sidebarOpen) return;
    const trigger = mobileTrigger.current;
    const sidebar = sidebarRef.current;
    sidebar?.querySelector<HTMLButtonElement>('[data-testid="sidebar-hide"]')?.focus({ preventScroll: true });
    return () => {
      if (!document.querySelector('[role="dialog"]') &&
        (sidebar?.contains(document.activeElement) || document.activeElement === document.body)) {
        trigger?.focus({ preventScroll: true });
      }
    };
  }, [compact, sidebarOpen]);
  useEffect(() => {
    if (peek !== "leaving") return;
    // Also clear the floating layout when an OS motion override skips animationend.
    const timer = setTimeout(() => setPeek("closed"), 200);
    return () => clearTimeout(timer);
  }, [peek]);
  useEffect(() => {
    if (!sidebarOpen && !preview) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) dismissPreview();
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !sidebarRef.current?.contains(event.target)
        && !event.target.closest('[data-radix-popper-content-wrapper], [role="dialog"]')) dismissPreview();
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("pointerdown", outside);
    };
  }, [sidebarOpen, preview, dismissPreview]);

  const chatView=route==="ai"&&workspace.role!=="GUEST"?searchParams.get("v")??"":null;
  const fullChat=useMemo(()=>chatView===null?null:assistantPage(chatView),[chatView]);
  const tabPages=useMemo(()=>workspace.role==="GUEST"?pagesById:
    assistantTabs(pagesById,chatThreads,agents,fullChat,agentProfile?.name||"Jarvis"),
    [workspace.role,pagesById,chatThreads,agents,fullChat,agentProfile?.name]);
  const documentId=fullChat?assistantTabId(fullChat):pageId;
  const activeChatId=fullChat ? fullChat.kind==="chat"?fullChat.id:null : chatThreadId;
  const showingChat=chatOpen||!!fullChat;
  const currentAgent=fullChat?fullChat.kind==="agent"?fullChat.id:undefined:dockAgent;
  const tabManager = useDocumentTabs({
    workspaceId: workspace.id, pages:tabPages,pageId:documentId, pagePrefix, locale,
    viewId: fullChat||overlay && !sidePage ? null : searchParams.get("v"),
  });
  const { tabs: openTabs, active: activeTab, select: switchTab, close: closeTab, reopen: reopenTab,
    hrefForTab, openingPage, openInTab } = tabManager;
  const exitChatTab=useCallback(()=>{
    setChatOpen(true);
    const last=openTabs.filter(t=>!t.node.assistant).sort((a,b)=>b.entry.visitedAt-a.entry.visitedAt)[0];
    if(last)switchTab(last.entry.key);
    else router.push(pagePrefix.slice(0,-1));
  },[openTabs,switchTab,router,pagePrefix]);
  useEffect(()=>{
    function open(event:Event) {
      if(workspace.role==="GUEST")return;
      const {page,separate}=(event as CustomEvent<{page:AssistantPage;separate:boolean}>).detail;
      const target=assistantTabId(page);
      dismissPreview();
      setChatOpen(false);
      setChatDraft("");setChatMode(undefined);setChatSkill(undefined);
      setChatThreadId(page.kind==="chat"?page.id:null);
      if(separate&&tabPages.has(target))openInTab(target);
      else {
        if(separate)openingPage.current=target;
        router.push(assistantHref(pagePrefix,page));
      }
    }
    function removeAgent(e:Event){
      const id=(e as CustomEvent<string>).detail;
      if(fullChat?.kind==="agent"&&fullChat.id===id)router.replace(assistantHref(pagePrefix,{kind:"new"}));
      setDockAgent(current=>current===id?undefined:current);
    }
    function deleted(e:Event){
      const id=(e as CustomEvent<string>).detail;
      if(fullChat?.kind==="chat"&&fullChat.id===id)router.replace(assistantHref(pagePrefix,{kind:"new"}));
      if(chatThreadId===id)setChatThreadId(null);
    }
    window.addEventListener(OPEN_CHAT_TAB,open);
    window.addEventListener("latent:agent-deleted",removeAgent);
    window.addEventListener("latent:chat-deleted",deleted);
    return ()=>{
      window.removeEventListener(OPEN_CHAT_TAB,open);
      window.removeEventListener("latent:agent-deleted",removeAgent);
      window.removeEventListener("latent:chat-deleted",deleted);
    };
  },[workspace.role,dismissPreview,tabPages,openInTab,openingPage,router,pagePrefix,fullChat,chatThreadId]);
  useEffect(()=>{
    if(fullChat) {
      setChatOpen(false);
      setChatThreadId(fullChat.kind==="chat"?fullChat.id:null);
      setDockAgent(fullChat.kind==="agent"?fullChat.id:undefined);
    }
  },[fullChat]);
  const startupPage = useCallback(() => {
    if (getTabPreferences().startup !== "last") {
      const landing = user.id && readPreference(landingPageKey(workspace.id, user.id));
      return landing && pagesById.has(landing) ? landing : null;
    }
    try { return lastActivePage(localStorage.getItem("notion:recent-pages:" + workspace.id), pagesById); }
    catch { return null; }
  }, [workspace.id, user.id, pagesById]);
  useLayoutEffect(() => {
    if (!local || launched.current || !isTauri() || location.hash !== "#jarvis-launch") return;
    const restore = !guideOpen && !overlay && contentPath === "/w/" + workspace.slug && !location.search
      ? startupPage() : null;
    launched.current = finishDesktopLaunch(workspace.id, locale, () =>
      router.prefetch("/w/" + workspace.slug + "/settings"), restore ?? pageId);
  }, [local, workspace.id, workspace.slug, locale, router, guideOpen, overlay, contentPath, startupPage, pageId]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (guideOpen || contentPath !== "/w/" + workspace.slug || overlay || window.location.search || window.location.hash) return;
    const last = startupPage();
    if (last) router.replace(hrefForTab(last));
  }, [contentPath, guideOpen, hrefForTab, overlay, router, startupPage, workspace.slug]);

  // Restore the persisted desktop-sidebar state after mount so SSR and the
  // first client paint agree.
  useEffect(() => {
    try {
      setSidebarHidden(window.localStorage.getItem(SIDEBAR_HIDDEN_STORAGE_KEY) === "1");
    } catch {
      /* private mode / storage blocked: keep it visible */
    }
  }, []);

  const stripRef = useRef<HTMLElement>(null);
  const visibleTabs = openTabs.filter(({ entry }) => !entry.group?.collapsed);
  const tabOrder = openTabs.map(({ entry }) => [entry.key, entry.pinned, entry.group?.id, entry.group?.collapsed].join(":")).join("/");
  useFlipList(stripRef, [tabOrder]);
  const compactTabs = useTabStrip(stripRef, tabOrder, activeTab);
  const pinCount = visibleTabs.filter(t => t.entry.pinned).length;
  const fullCount = visibleTabs.length - pinCount + Number(!documentId);
  const fixedWidth = pinCount * 44 + tabManager.groups.reduce((width, group) =>
    width + Math.min(155, (group.name.trim() || desktopLabel(locale, "Tab group")).length * 10 + 43), 0);

  const newTab = useCallback(() => {
    if (getTabPreferences().search) {
      setOpeningTab(true);
      setQuickOpen(true);
      return;
    }
    const last = startupPage();
    if (last && last !== pageId) openInTab(last);
    else router.push("/w/" + workspace.slug);
  }, [openInTab, startupPage, pageId, router, workspace.slug]);
  useEffect(() => {
    if (!quickOpen){setOpeningTab(false);setFindChats(null)}
  }, [quickOpen]);

  const toggleSidebar = useCallback(() => {
    if (compact) { setSidebarOpen((open) => !open); return; }
    dismissPreview();
    if (split) { setPeekSidebar(prev => !prev); return; }
    const next = !sidebarHidden;
    skipPeekUntil.current = performance.now() + 300;
    try {
      window.localStorage.setItem(SIDEBAR_HIDDEN_STORAGE_KEY, next ? "1" : "0");
    } catch { /* still applies in memory */ }
    setSidebarHidden(next);
  }, [compact, dismissPreview, sidebarHidden, split]);

  // The resize handle owns the drag; we only mirror "a drag is active" onto the
  // wrapper so `.u-no-transition` freezes every descendant while it moves.
  const beginSidebarResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const target = event.target as Element | null;
      if (!target?.closest('[data-testid="sidebar-resize"]')) return;
      setSidebarResizing(true);
      const stop = () => {
        setSidebarResizing(false);
        window.removeEventListener("pointerup", stop);
        window.removeEventListener("pointercancel", stop);
      };
      window.addEventListener("pointerup", stop);
      window.addEventListener("pointercancel", stop);
    },
    [],
  );

  const createNewPage = useCallback(async () => {
    preloadEditor();
    const outcome = await safeAction(() =>
      createPageAction({ workspaceId: workspace.id, parentId: null, returnTreeEntry: !!acceptPage }), { retries: 0 },
    );
    if (!outcome.ok) { toast.error(outcome.error); return; }
    const result = outcome.value;
    if ("error" in result) { toast.error(result.error); return; }
    if ("ok" in result) {
      setPaletteOpen(false);
      setQuickOpen(false);
      if (result.entry) await acceptPage?.(result.entry);
      router.push(`/w/${workspace.slug}/${result.id}`);
    }
  }, [router, workspace.id, workspace.slug, acceptPage]);

  // `?chat=<threadId>` deep-links a conversation: it opens on load (and on
  // navigation, e.g. from a shared link), so a discussion is addressable.
  const requestedThread = searchParams.get("chat");
  useEffect(() => {
    if (requestedThread) {
      setChatThreadId(requestedThread);setDockAgent(undefined);
      setChatOpen(true);
    }
  }, [requestedThread]);

  const { resolvedTheme, setTheme } = useTheme();

  const openWindow = useCallback(() => {
    const id = document.querySelector<HTMLElement>('.db-peek[data-state="open"]')?.dataset.rowId || selectedPageId;
    const view = id && pageId === id ? searchParams.get("v") ?? undefined : undefined;
    void openDocumentWindow(id ? hrefForTab(id, view) : pagePrefix.slice(0,-1),locale);
  },[selectedPageId,pageId,pagePrefix,searchParams,hrefForTab,locale]);

  const copyPage = useCallback((nameOnly:boolean) => {
    if (local && !nameOnly) return false;
    if (quickOpen) {
      if (!nameOnly) document.querySelector<HTMLButtonElement>(".desktop-finder [data-finder-copy]")?.click();
      return false;
    }
    if (paletteOpen || (overlay && !sidePage) || !selectedPageId ||
      document.querySelector('[role=dialog][data-state=open]:not([data-center-peek])')) return false;
    const peek = document.querySelector<HTMLElement>('.db-peek[data-state="open"]');
    const id = peek?.dataset.rowId || selectedPageId;
    const panel = peek ?? document.querySelector<HTMLElement>('[data-document-active="true"]');
    const title = panel?.querySelector<HTMLTextAreaElement>(".latent-page-title")?.value
      ?? pagesById.get(id)?.title;
    const text = nameOnly ? title?.trim() || t(locale,"untitled") : window.location.origin + pagePrefix + encodeURIComponent(id);
    const failed = () => toast.error(desktopLabel(locale,nameOnly ? "Could not copy" : "Could not copy link"));
    if (!navigator.clipboard) failed();
    else void navigator.clipboard.writeText(text)
      .then(() => toast.success(desktopLabel(locale,nameOnly ? "Page name copied" : "Link copied to clipboard")))
      .catch(failed);
    return true;
  }, [local,quickOpen,paletteOpen,overlay,sidePage,selectedPageId,pagePrefix,pagesById,locale]);

  // The page shortcut must win before the text alignment command when the
  // cursor is in the editor. A launcher's own Copy link shortcut wins there.
  useEffect(() => {
    const pageKey = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-recording]")) return;
      if (event.defaultPrevented || event.isComposing || !(event.metaKey || event.ctrlKey)) return;
      if (event.altKey) {
        if (!event.shiftKey && (event.code==="KeyL" || event.key.toLowerCase()==="l") && copyPage(true)) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      if (event.shiftKey && event.key.toLowerCase() === "r" && selectedPageId && !quickOpen && !paletteOpen
        && !document.querySelector('[role=dialog][data-state=open],[role=menu],.db-peek')
        && !(event.target instanceof Element && event.target.closest("[data-page-row],.assistant-dock"))) {
        const field = document.querySelector<HTMLTextAreaElement>('[data-document-active="true"] .latent-page-title');
        if (!field || field.readOnly || field.disabled) return;
        event.preventDefault();
        event.stopPropagation();
        field.focus();
        field.select();
        return;
      }
      if (event.key.toLowerCase() !== "l" && event.code !== "KeyL") return;
      if (event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        setTheme(resolvedTheme === "dark" ? "light" : "dark");
        return;
      }
      if (quickOpen) return;
      if (copyPage(false)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", pageKey, true);
    return () => window.removeEventListener("keydown", pageKey, true);
  }, [copyPage, selectedPageId, paletteOpen, quickOpen, resolvedTheme, setTheme]);

  // The desktop shell's native menu, served.
  //
  // `DesktopShellBridge` (rendered in the root layout) turns a menu click into a
  // `latent:shell:<id>` window event; this is where those become something. Each
  // one is a single line because the actions already exist — the menu was dead
  // only because nothing connected it to them.
  //
  // Listeners are attached even in the browser: no shell means no events, so the
  // cost is one idle handler, and a test or a deep link can dispatch the same
  // event to open the same surface.
  useEffect(() => {
    const step = (delta: -1 | 1) => {
      const id = adjacentTab(openTabs.map(tab => tab.entry.key), activeTab, delta);
      if (id) switchTab(id);
    };
    const handlers: Array<[ShellMenuEvent, () => void]> = [
      ["new-window", openWindow],
      ["previous-tab", () => step(-1)],
      ["next-tab", () => step(1)],
      ["copy-page-name", () => copyPage(true)],
      ["toggle-sidebar", toggleSidebar],
      ["new-note", () => void createNewPage()],
      ["new-tab", newTab],
      ["reopen-tab", reopenTab],
      ["close-tab", () => {
        if (quickOpen) setQuickOpen(false);
        else if (paletteOpen) setPaletteOpen(false);
        else if (overlay) router.back();
        else if (activeTab) closeTab(activeTab);
        else if (openTabs.length) switchTab(openTabs[openTabs.length - 1].entry.key);
      }],
      ["quick-find", () => { if(!openSelectedLink()) setQuickOpen(true); }],
      ["search", () => router.push(`/w/${workspace.slug}/search`)],
      ["settings", () => {
        const search = document.querySelector<HTMLInputElement>(".settings-window[data-state=open] .settings-search input");
        if (search) { search.focus(); search.select(); return; }
        router.push("/w/" + workspace.slug + "/settings");
      }],
      ["shortcuts", () => setShortcutsOpen(true)],
      ["about", () => setAboutOpen(true)],
      ["diagnostics", () => setDiagnosticsOpen(true)],
      [
        "backup",
        () => {
          // The shell stops the server, copies the data directory and restarts,
          // so this is genuinely slow (seconds) — hence a promise, not a click
          // that looks ignored. See `commands::backup_now`.
          const call = invokeShell("backup_now");
          if (!call) return;
          void call
            .then((result) =>
              typeof result === "string"
                ? toast.success(`${t(locale, "backupCreated")} · ${result}`)
                : toast.error(t(locale, "backupFailed")),
            )
            .catch(() => toast.error(t(locale, "backupFailed")));
        },
      ],
      [
        "check-update",
        () => {
          const call = invokeShell("check_update");
          if (!call) return;
          void call
            .then((version) =>
              typeof version === "string" && version.trim() !== ""
                ? // `toast.message`, not `toast.info`: the info variant is banned
                  // by the coherence gate (docs/specs/notifications.md R82.30).
                  toast.message(`${t(locale, "updateAvailable")} ${version}`)
                : toast.success(t(locale, "upToDate")),
            )
            .catch(() => toast.error(t(locale, "upToDate")));
        },
      ],
    ];

    const bound = handlers.map(([id, run]) => {
      const event = shellWindowEvent(id);
      const listener = () => {
        // Native accelerators bypass the web dialog's keyboard trap.
        if (!guideOpen) run();
      };
      window.addEventListener(event, listener);
      return [event, listener] as const;
    });
    return () => {
      for (const [event, listener] of bound) {
        window.removeEventListener(event, listener);
      }
    };
  }, [guideOpen, createNewPage, openWindow, copyPage, toggleSidebar, locale, router, workspace.slug, activeTab, newTab, reopenTab, closeTab, switchTab, openTabs, quickOpen, paletteOpen, overlay]);

  // Any surface can open a conversation by dispatching OPEN_CHAT_EVENT.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ threadId?: string; prompt?: string;skillPageId?:string; mode?: "suggest" }>).detail;
      if(fullChat)exitChatTab();
      setChatMode(detail?.mode);
      setChatSkill(detail?.skillPageId);
      setChatDraft(detail?.prompt ?? "");
      dismissPreview();
      setChatThreadId(detail?.threadId ?? null);
      setDockAgent(undefined);
      setChatOpen(true);
    };
    const focusDiscussions=()=>setChatOpen(false);
    window.addEventListener(FOCUS_DISCUSSIONS,focusDiscussions);
    window.addEventListener(OPEN_CHAT_EVENT, handler);
    return () => {
      window.removeEventListener(FOCUS_DISCUSSIONS,focusDiscussions);
      window.removeEventListener(OPEN_CHAT_EVENT, handler);
    };
  }, [dismissPreview, fullChat,exitChatTab]);

  // The floating launcher sends choices only to the originating webview.
  // Keep its listener attached as tabs and route data change.
  const chooseCommand = useRef<(payload: unknown) => void>(() => {});
  useEffect(() => {
    chooseCommand.current = (payload) => {
      const choice = commandChoice(payload);
      if (!choice) return;
      setQuickOpen(false);
      setPaletteOpen(false);
      setShortcutsOpen(false);
      dismissPreview();
      if (choice.kind === "ask") {
        if (workspace.role === "GUEST") return;
        if (overlay && !sidePage) router.replace(contentPath);
        window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT, {detail: {prompt:choice.prompt}}));
      } else if (choice.kind === "route") {
        router.push("/w/" + workspace.slug + choice.path);
      } else if (choice.separate && tabPages.has(choice.id)) {
        openInTab(choice.id);
      } else {
        if (choice.separate) openingPage.current = choice.id;
        router.push(pagePrefix + choice.id);
        if (choice.created || !tabPages.has(choice.id)) router.refresh();
      }
    };
  }, [workspace.role,workspace.slug,router,contentPath,overlay,sidePage,tabPages,dismissPreview,openInTab,openingPage,pagePrefix]);
  useEffect(() => listenShell("shell://command-choice", value => chooseCommand.current(value)) ?? undefined, []);

  // The desktop menu and browser use the same search surface. Keep the
  // browser's own tab-management shortcuts outside the native app.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || !(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (event.altKey && event.shiftKey && (event.code === "KeyL" || key === "l")) {
        event.preventDefault();
        if (!event.repeat) writePreference(HIGH_CONTRAST_KEY,readPreference(HIGH_CONTRAST_KEY)==="1"?"off":"1");
        return;
      }
      if (event.altKey !== event.shiftKey && (event.code === "Slash" || key === "/" || key === "?")) {
        if (event.repeat) { event.preventDefault();return; }
        setQuickOpen(false);
        setPaletteOpen(false);
        setShortcutsOpen(open => !open);
      } else if (event.altKey) return;
      else if ((key === "k" || (key === "p" && (!selectedPageId || (overlay && !sidePage)))) && event.shiftKey) {
        setQuickOpen(false);
        setPaletteOpen((open) => !open);
      } else if (key==="u" && event.shiftKey && selectedPageId && (!overlay || sidePage) && !quickOpen && !paletteOpen) {
        const peek=document.querySelector<HTMLElement>('.db-peek[data-state="open"]');
        const parent=pagesById.get(peek?.dataset.rowId||selectedPageId)?.parentId;
        if (parent && pagesById.has(parent)) router.push(hrefForTab(parent));
        else if (!peek) router.push(pagePrefix.slice(0,-1));
        else return;
      } else if (!event.shiftKey && (key === "k" || key === "p")) {
        if (key==="k" && openSelectedLink()) { event.preventDefault(); return; }
        setPaletteOpen(false);
        setQuickOpen((open) => !open);
      } else if (event.shiftKey && key === "enter" && selectedPageId &&
        !document.querySelector('[role=dialog][data-state=open],[role=menu]') &&
        !(event.target instanceof Element && event.target.closest("textarea,input,[contenteditable=true]"))) {
        openInTab(selectedPageId);
      } else if (key === "n" && event.shiftKey && isDesktop()) {
        if (!event.repeat) openWindow();
      } else if (key === "n" && !event.shiftKey && workspace.role !== "GUEST") {
        if (!event.repeat) void createNewPage();
      } else if (key === "\\" || event.code === "Backslash") {
        toggleSidebar();
      } else if (key === "t" && isDesktop()) {
        if (!event.shiftKey) newTab();
        else reopenTab();
      } else if (key === "tab" && event.ctrlKey && isDesktop()) {
        const id = adjacentTab(openTabs.map(tab => tab.entry.key), activeTab, event.shiftKey ? -1 : 1);
        if (id) switchTab(id);
      } else if (/^[1-9]$/.test(key) && !event.shiftKey && isDesktop()) {
        const tab = key === "9" ? openTabs.at(-1) : openTabs[Number(key) - 1];
        if (!tab) return;
        switchTab(tab.entry.key);
      } else if (key === "w" && !event.shiftKey && isDesktop() && (pageId || openTabs.length)) {
        if (activeTab) closeTab(activeTab);
        else switchTab(openTabs[openTabs.length - 1].entry.key);
      } else if (((key === "i" && event.shiftKey) || (key === "j" && !event.shiftKey)) &&
        workspace.role !== "GUEST" && !quickOpen && !paletteOpen && !overlay && !fullChat &&
        !document.querySelector('[role=dialog][data-state=open],[role=menu][data-state=open]')) {
        dismissPreview();
        setChatOpen((open) => !open);
      } else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dismissPreview, fullChat, createNewPage, openWindow, toggleSidebar, pageId, selectedPageId, sidePage, newTab, activeTab, reopenTab, closeTab, workspace.role, openInTab, openTabs, pagesById, switchTab, overlay, quickOpen, paletteOpen, router, hrefForTab, pagePrefix]);

  return (
    <VisitHistory viewId={searchParams.get("v")} key={workspace.id} openInTab={openInTab} openInPeek={openInPeek} workspaceId={workspace.id} workspacePath={overlay || route === "settings" ? null : pathname} contentPath={contentPath} pageId={pageId} meetings={meetingEvents} openTickets={openTickets}>
    <AppendCreatedPage.Provider value={acceptPage}>
    <ConfirmedPageTitle.Provider value={local ? confirmTitle : null}>
    <CustomAgents.Provider value={agentDirectory}>
    {local&&<LocalNotices workspaceId={workspace.id} slug={workspace.slug} locale={locale} unread={inbox.badge} events={meetingEvents} prefs={notices}/>}
    <SidebarProvider local={local} key={workspace.id+":"+user.id} initial={sidebar} workspace={workspace} tree={tree} threads={chatThreads} hasTeamspaces={teamspaces.length>0} locale={locale} userId={user.id}>
    <LocalAutofill workspaceId={workspace.id} actor={user.id} locale={locale}
      enabled={workspace.role==="OWNER" && chatModel.provider==="codex"}>
    <div ref={workspaceRef} className="workspace-root flex" data-mac-shell={nativeBar || undefined} data-sidebar-resizing={sidebarResizing || undefined} onClickCapture={event => {
      const inTab = event.metaKey || event.ctrlKey;
      if (inTab === event.altKey || event.shiftKey || event.button !== 0) return;
      const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
      if (!link || link.origin !== location.origin || !link.pathname.startsWith(pagePrefix) ||
        link.hash || link.hasAttribute("download")) return;
      const id = link.pathname.slice(pagePrefix.length);
      const query = new URLSearchParams(link.search);
      const viewId = query.get("v");
      if (!pagesById.has(id) || (link.search && (!viewId || query.size !== 1 ||
          !pagesById.get(id)?.views?.some(view => view.id === viewId)))) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.altKey) openInPeek(id, viewId ?? undefined);
      else openInTab(id, undefined, viewId ?? undefined);
    }}>
      <RouteProgress />
      <div
        data-testid="workspace-sidebar"
        ref={sidebarRef}
        data-collapsed={collapsed}
        data-preview={collapsed && preview}
        data-leaving={collapsed && peek === "leaving" || undefined}
        data-mobile={sidebarOpen}
        inert={!visibleSidebar}
        onMouseLeave={event => { if (collapsed && !sidebarResizing && event.currentTarget.contains(event.target as Node)) previewSidebar(false); }}
        onPointerDown={beginSidebarResize}
        className={cn(
          "workspace-sidebar fixed inset-y-0 left-0 z-40 md:static md:z-auto",
            // Freeze transitions while the resize handle is held (1:1 drag).
          sidebarResizing && "u-no-transition",
        )}
      >
        <div className="sidebar-clip" onAnimationEnd={event => {
          if (event.target === event.currentTarget && peek === "leaving") setPeek("closed");
        }}>
        <Sidebar
          onSetup={canSetup ? () => setGuide({ id: workspace.id, first: initialGuide }) : undefined}
          workspace={workspace}
          workspaces={workspaces}
          tree={tree}
          teamspaces={teamspaces}
          chatThreads={chatThreads}
          meetingEvents={meetingEvents}
          calendarFeeds={calendarFeeds}
          projects={projects}
          openTickets={openTickets}
          favorites={visibleFavorites}
          user={user}
          unreadCount={local&&!notices.badge?0:inbox.badge}
          onInbox={()=>{dismissPreview();
            if(inboxPage){
              const overlay = document.querySelector<HTMLButtonElement>('.workspace-overlay[data-panel="inbox"] .workspace-overlay-bar button:last-child');
              if(overlay)overlay.click();
              else document.querySelector<HTMLElement>(".inbox-page h1")?.focus();
              return;
            }
            inbox.show(inbox.mode==="closed"?"floating":"closed");}}
          preloadInbox={()=>void InboxPanel.preload()}
          inboxOpen={inboxPage||inbox.mode!=="closed"}
          locale={locale}
          onOpenQuickFind={() => setQuickOpen(true)}
          preloadQuickFind={QuickFind.preload}
          onHideSidebar={toggleSidebar}
          onCloseMobile={dismissPreview}
          onOpenPalette={() => setPaletteOpen(true)}
          preview={preview}
          compactHost={collapsed ? compactHost : null}
          onWidth={setSidebarWidth}
          onPreview={previewSidebar}
        />
        </div>
      </div>

      <button type="button" aria-label={t(locale, "closeNavigation")} onClick={dismissPreview}
        data-visible={compact && sidebarOpen} inert={!compact || !sidebarOpen}
        className="workspace-scrim fixed inset-0 z-30 bg-overlay md:hidden" />
      <div inert={compact && sidebarOpen} className="flex min-w-0 flex-1 flex-col">
        <div className="workspace-mobile flex h-12 shrink-0 items-center gap-2 bg-bg px-3 md:hidden">
          <button type="button" ref={mobileTrigger} aria-expanded={sidebarOpen} aria-label={t(locale, "openNavigation")} onClick={() => setSidebarOpen(true)} className="focus-ring shell-icon">
            <Menu />
          </button>
          <span className="flex-1 truncate text-sm font-medium">{pageId ? pagesById.get(pageId)?.title : routeTitle}</span>
          <button type="button" aria-label={t(locale, "search")} onPointerEnter={QuickFind.preload}
            onFocus={QuickFind.preload} onClick={() => setQuickOpen(true)} className="focus-ring shell-icon"><Search /></button>
        </div>
        <div className="workspace-bar" data-collapsed={collapsed || undefined}>
          <div ref={setCompactHost} className="sidebar-compact-host" />
          {nativeBar && compact && <button type="button" aria-expanded={sidebarOpen} aria-label={t(locale,"openNavigation")} onClick={()=>setSidebarOpen(true)} className="shell-icon focus-ring workspace-compact-toggle"><Menu/></button>}
          <NavHistory locale={locale} className="mx-1" />
          <nav ref={stripRef} data-testid="workspace-tabs" aria-label={desktopLabel(locale, "Open tabs")} className="tab-scroll flex h-full min-w-0 overflow-x-auto"
            style={{ width: "calc(var(--tab-width) * " + fullCount + " + " + fixedWidth + "px)" }}>
            {openTabs.map(({ entry, node }, index) => (
              <Fragment key={entry.key}>
                {entry.group && openTabs[index - 1]?.entry.group?.id !== entry.group.id && (
                  <TabGroupChip manager={tabManager} group={entry.group} first={entry.key} locale={locale} />
                )}
                {!entry.group?.collapsed && <DocumentTab node={node} entry={entry} active={activeTab === entry.key}
                  locale={locale} href={tabLocation(pagePrefix, node, entry.viewId)} manager={tabManager} />}
              </Fragment>
            ))}
            {!documentId && (
              <div className="tab gap-2" data-active="" aria-current="page">
                <RouteIcon className="size-4" /><span className="flex-1 truncate">{routeTitle}</span>
                {openTabs.length > 0 && <button type="button" className="tab-close focus-ring rounded-xs p-1 hover:bg-surface-2"
                  aria-label={t(locale, "close") + " " + routeTitle}
                  onClick={() => switchTab(openTabs[openTabs.length - 1].entry.key)}><X className="size-3.5" /></button>}
              </div>
            )}
          </nav>
          {compactTabs && openTabs.length > 0 && (
            <TabListMenu tabs={openTabs} select={switchTab} locale={locale} active={activeTab}/>
          )}
          <button type="button" aria-label={desktopLabel(locale, "New tab")} title={desktopLabel(locale, "New tab")} className="shell-icon focus-ring ms-1" onClick={newTab}><Plus /></button>
          <div className="workspace-drag h-full flex-1">
            {nativeBar && process.env.NODE_ENV === "development" && <span>Jarvis Dev</span>}
          </div>
        </div>
        <div className="workspace-stage flex min-h-0 min-w-0 flex-1"
          data-chat-open={chatOpen && !fullChat && workspace.role !== "GUEST" || undefined}>
          {!inboxPage&&inbox.mode!=="closed"&&<InboxPanel key={workspace.id} workspaceId={workspace.id} slug={workspace.slug}
            locale={locale} pinned={inbox.mode==="pinned"} show={inbox.show} unread={inbox.badge}/>}
          <AgentAvailable.Provider value={workspace.role !== "GUEST" && chatModel.provider === "codex"}>
          <WorkspacePages.Provider value={pagesById}>
          <SkillProvider submit={launchSkill} key={workspace.id} initial={agentSkills} workspaceId={workspace.id} slug={workspace.slug} locale={locale}>
          <AgentIdentity.Provider value={{profile:agentProfile??DEFAULT_PROFILE,
            personalize:agentProfile?()=>setAgentSettings(true):undefined}}>
          {agentProfile&&agents.some(a=>a.hasTriggers)&&<AgentWork workspaceId={workspace.id} locale={locale}/>}
          {customAgent&&agentProfile&&<CustomAgentSettings key={workspace.id+(customAgent.id??"new")}
            workspaceId={workspace.id} skills={agentSkills??[]} {...customAgent} locale={locale} close={()=>editAgent(undefined)}/>}
          {agentSettings && agentProfile && <Personalize
            key={workspace.id} initial={agentProfile} workspaceId={workspace.id} slug={workspace.slug} locale={locale}
            onNavigate={()=>setChatOpen(false)} onDismiss={()=>setAgentSettings(false)}/>}
          <ActiveDocument.Provider value={!inSide}>
          <RowDock.Provider value={compact || sidePage ? null : setRowDocked}>
          <main id="main" data-document-active={!inSide} data-mirror-editor={samePane || undefined}
            onFocusCapture={() => { if (inSide) setLeftSelected(true); }}
            onPointerDownCapture={() => { if (inSide) setLeftSelected(true); }} inert={chatOverlay && showingChat} className="workspace-main scrollbar-thin min-w-0 flex-1 overflow-y-auto"
            data-route={pageId ? "document" : route || "home"}>
          {!pageId && utility && (
            <WorkspaceRouteBar segment={route} locale={locale} slug={workspace.slug}
              name={workspace.name} onSearch={() => setQuickOpen(true)} />
          )}
          <WorkspaceContent routeKey={routeKey}>
          {/* Keyed on the route so the fade replays per navigation; the tab
              strip above stays mounted, and the sidebar lives outside <main>
              entirely, so neither re-mounts or flickers. `--dur-2` (180ms) is the
              page-transition tier the design spec asks for (150–250ms); `--dur-1`
              was a hair fast to read as a transition rather than a blink.

              `animationFillMode: backwards` is load-bearing, not a preference.
              The `animate-fade` token fills (`both`) because a fade-*out* must
              hold its end state, and a *filled* animation on `opacity` keeps the
              element a **stacking context** for as long as it applies. A
              stacking context cannot be escaped by its descendants, so every
              `fixed` surface rendered inside this wrapper - the ticket drawer,
              the database peek, the editor's popovers - was painted inside this
              element's level and therefore *behind* the docked AI panel, which is
              a later flex sibling of `<main>` no matter how high its z-index was.
              `backwards` holds the from-state before the fade starts (which is
              all a 0-delay fade needs) and releases the wrapper afterwards.
              `npm run check:layering` measures both halves of that contract. */}
          <div
            key={routeKey}
            className="animate-fade"
            style={{
              // A ready local document must be readable on its very first frame.
              animationDuration: local && pageId ? "var(--dur-instant)" : "var(--dur-2)",
              animationFillMode: "backwards",
            }}
          >
            {/* A deep link can leave settings in the main slot when a settings
                subroute is intercepted. Mount only the top dialog in that case. */}
            {route === "settings" && panelSegment === "(.)settings" ? null : children}
          </div>
          </WorkspaceContent>
        </main>
        <div id="workspace-row-dock" className="contents"/>
        </RowDock.Provider>
        </ActiveDocument.Provider>
        {sidePage && <ActiveDocument.Provider value={inSide}><DocumentPeek key={sidePage.id} page={sidePage} slug={workspace.slug} locale={locale}
          same={samePane} active={inSide} activate={() => setLeftSelected(false)}>
          {panels}
        </DocumentPeek></ActiveDocument.Provider>}
        {/* One floating entry point to the assistant, bottom-right. It has to be a
          direct child of the shell: a `transform`/`backdrop-filter` ancestor would
          re-root its `position: fixed` (see the popover notes in DESIGN_SYSTEM). */}
      {guideOpen && guide && (
        <LocalGuide
          key={"guide:" + workspace.id}
          first={guide.first}
          canSyncOneDrive={canSyncOneDrive}
          workspace={workspace}
          name={user.name}
          locale={locale}
          model={chatModel}
          onClose={() => setGuide(null)}
        />
      )}
      <ReplyMotionProvider key={workspace.id}>
      {workspace.role !== "GUEST" && !fullChat && <ChatFab onIntent={preloadChatPanel} open={chatOpen} onOpen={() => setChatOpen(true)} locale={locale} />}

      {workspace.role !== "GUEST" && (
        <ChatDock open={showingChat} routeFull={!!fullChat} onExitRoute={exitChatTab} prepareOnIdle={nativeDesktop ? ChatPanel.preload : undefined} locale={locale} onOverlayChange={setChatOverlay} onClose={() => setChatOpen(false)}>
          <ChatPanel
            editorRequest={editorRequest} onClaimEditorRequest={()=>setEditorRequest(undefined)}
            requestedThreadId={activeChatId} requestedAgent={currentAgent}
            fullTab={fullChat?documentId??undefined:undefined}
            onThreadChange={(id,created,agentId)=>{
              setChatThreadId(id);setDockAgent(id?undefined:agentId);
              if(!fullChat)return;
              const target=assistantHref(pagePrefix,id?{kind:"chat",id}:agentId?{kind:"agent",id:agentId}:{kind:"new"});
              if(created)router.replace(target);else router.push(target);
            }}
            visible={showingChat}
            workspaceId={workspace.id}
            slug={workspace.slug}
            thread={
              chatThreads.find((thread) => thread.id === activeChatId) ?? null
            }
            threads={chatThreads}
            modelLabel={aiModel}
            chatModel={chatModel}
            attachments={attachments}
            locale={locale}
            onClose={() => { setChatOpen(false); setChatDraft(""); setChatMode(undefined); }}
            activePageId={selectedPageId}
            initialDraft={chatDraft}
            initialMode={chatMode}
            initialSkillId={chatSkill}
            key={workspace.id}
          />
        </ChatDock>
        )}
      </ReplyMotionProvider>
          </AgentIdentity.Provider>
          </SkillProvider>
          </WorkspacePages.Provider>
          </AgentAvailable.Provider>
      </div>
      </div>
      <DeferredDialog open={quickOpen}>
        <QuickFind
          local={local}
          pageId={pageId}
          onCommands={() => {
            setQuickOpen(false);
            if (nativeDesktop) router.push("/w/" + workspace.slug + COMMAND_SETTINGS);
            else setPaletteOpen(true);
          }}
          pages={searchablePages}
          workspaceName={workspace.name}
          teamspaces={teamspaces}
          chatSearch={!!findChats} chatScope={findChats??"all"} key={findChats??"pages"} openingTab={openingTab}
          openTabs={openTabs.map(({ node }) => node.id)}
          openInTab={openInTab}
          openCreatedTab={id => {
            // The create response can precede the updated layout tree.
            openingPage.current = id;
            router.push(tabLocation(pagePrefix, { id }));
          }}
          canCreate={workspace.role !== "GUEST"}
          open={quickOpen}
          onOpenChange={setQuickOpen}
          workspaceId={workspace.id}
          workspaceSlug={workspace.slug}
          locale={locale}
        />
      </DeferredDialog>
      <DeferredDialog open={paletteOpen}>
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          workspaceSlug={workspace.slug}
          locale={locale}
          pages={searchablePages}
          canCreate={workspace.role !== "GUEST"}
          onCreatePage={() => void createNewPage()}
          onToggleSidebar={toggleSidebar}
          onQuickFind={() => setQuickOpen(true)}
          onShortcuts={() => setShortcutsOpen(true)}
          canFindInPage={!!pageId && !overlay}
        />
      </DeferredDialog>
      <DeferredDialog open={shortcutsOpen}>
        <ShortcutsDialog
          open={shortcutsOpen}
          canCreate={workspace.role !== "GUEST"}
          onClose={() => setShortcutsOpen(false)}
          locale={locale}
        />
      </DeferredDialog>
      <DeferredDialog open={aboutOpen}>
        <AboutDialog
          open={aboutOpen}
          onClose={() => setAboutOpen(false)}
          locale={locale}
        />
      </DeferredDialog>
      <DeferredDialog open={diagnosticsOpen}>
        <DiagnosticsDialog
          open={diagnosticsOpen}
          onClose={() => setDiagnosticsOpen(false)}
          locale={locale}
        />
      </DeferredDialog>
    </div>
    {!sidePage && panels}
    </LocalAutofill>
    </SidebarProvider>
    </CustomAgents.Provider>
    </ConfirmedPageTitle.Provider>
    </AppendCreatedPage.Provider>
    </VisitHistory>
  );
}
