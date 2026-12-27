"use client";

import { JarvisMark } from "@/components/brand/jarvis-mark";
import { commandKeyLabel, commandResponse, nativeSearchAvailable, requestCommand, type CommandChoice } from "@/lib/command-search";
import { desktopLabel } from "@/lib/desktop-locale";
import {FinderChatRow,ChatPreview,useChatResults} from "./finder-chats";
import {chatLink,openChatTab} from "@/lib/chat-location";
import { searchHref } from "@/lib/live-search";
import { lazyClient } from "@/components/ui/lazy-client";
import { PageGlyph } from "@/components/page-glyph";

import { Fragment, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleFadingPlus, CornerDownLeft, File, House, Inbox, LayoutTemplate, Loader2, PanelRight, Search, Settings, Trash2, X } from "lucide-react";
import { defaultFindDisplay, findDisplayPrefs, visitPeriod } from "@/lib/search-preview";
import { type FindAction, QuickFindPreview } from "@/components/quick-find-preview";
import type { PageTreeNode } from "@/server/queries";
import { OPEN_CHAT_EVENT } from "@/components/topbar/chat-bridge";
import { FindOrder, FinderOptions, QuickFindControls } from "@/components/quick-find-controls";
import { breadcrumbFromIndex } from "@/lib/breadcrumb";
import { formatRelativeTime } from "@/lib/i18n-format";
import { useIsMac } from "@/lib/use-is-mac";
import { safeAction } from "@/lib/actions-client";
import { DEFAULT_SEARCH_FILTERS, isFiltered, searchDestinations, type SearchFilters } from "@/lib/quick-find-filters";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  highlightRanges,
  moveActiveIndex,
} from "@/components/command-palette";
import {
  quickFindAction,
  type QuickFindResult,
} from "@/server/actions/search";
import { AppendCreatedPage } from "@/components/workspace-pages";
import { preloadEditor } from "@/components/editor/preload-editor";
import { createPageAction } from "@/server/actions/pages";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { highlightSnippet } from "@/lib/fuzzy";
import { rovingTabIndex } from "@/lib/keyboard-nav";
import { refineByRelevance } from "@/lib/search-ranking";
import {
  DEFAULT_SUMMARY_LENGTH,
  extractDescription,
  summarizeBlocks,
  truncateAtWord,
  type SummaryBlock,
} from "@/lib/page-summary";

const SidebarTrash = lazyClient(() => import("./sidebar/sidebar-trash").then(m => m.SidebarTrash));

function PendingPages({ preview }: { preview: boolean }) {
  return <div className="finder-panes finder-loading" aria-hidden="true">
    <div className="finder-results">
      <div className="finder-summary"><i /></div>
      {[70,20,25,48,42,55,61,12].map(width => (
        <div key={width}><i/><span style={{ width: width + "%" }}/></div>
      ))}
    </div>
    {preview && <div className="finder-preview"><i/><span/><span/><span/><span/></div>}
  </div>;
}

/**
 * Quick find (B43 / DS18): a debounced server search rendered as a premium
 * launcher — icon + muted breadcrumb + highlighted title per page row, recent
 * pages first, wrapped keyboard selection, and a "showing N of M" footer when
 * the list is capped.
 *
 * - **Search** stays server-side (`quickFindAction`), then an additive,
 *   lossless in-memory BM25 re-rank (`search-ranking.ts`, title-weighted) lifts
 *   title hits without dropping any server hit.
 * - **Recents first** — the last opened pages are remembered locally
 *   ({@link rememberVisit}) and shown on an empty query, and promoted to the
 *   top of a search ({@link orderRowsByRecents}).
 * - **Keyboard** — the input keeps focus while the shared
 *   `src/lib/keyboard-nav.ts` + {@link moveActiveIndex} helpers drive ↑↓
 *   (wrapping), Home/End and PageUp/PageDown over the flat row order.
 * - **a11y** — `role="dialog"` + `aria-modal` + focus restore come from
 *   `src/components/ui/dialog.tsx`; the input is labelled and carries
 *   `aria-activedescendant` for the active row, and a polite live region
 *   announces the result count.
 * - **Motion** — opens with `animate-rise`, the list scrolls with
 *   `.scrollbar-thin`, and the active row uses `--accent-soft`.
 */

/* ------------------------------------------------------------------ *
 * Copy
 * ------------------------------------------------------------------ */

/**
 * Strings the i18n catalogue does not yet carry, kept as complete sentences
 * with `{placeholder}` slots so they can be lifted into `src/lib/i18n.ts`
 * verbatim (see the follow-up note).
 */
export const QUICK_FIND_COPY = {
  databases: "Databases",
  results: "{n} results",
  showing: "Showing {shown} of {total}",
} as const;

/** Stable cmdk-free option id for the flat row list. */
const optionId = (index: number) => `quick-find-option-${index}`;

/**
 * How strongly a title hit outranks an equally frequent body hit in the shared
 * refinement below. Above `1` so the page name the user typed surfaces first,
 * matching the search page's and API's own BM25 refinement.
 */
const QUICK_FIND_TITLE_WEIGHT = 3;

/* ------------------------------------------------------------------ *
 * Model
 * ------------------------------------------------------------------ */

/** Ancestor names come only from the permission-filtered page index. */
export type QuickFindRow = QuickFindResult & {
  parents?: { id: string; title: string }[];
  destination?: string;
};

const destinations = { "": House, "/inbox": Inbox, "/settings": Settings, "/templates": LayoutTemplate, "/trash": Trash2 };

/** A locally remembered page visit (richer than `recent-pages.ts`, which keeps ids only). */
export type QuickFindRecent = {
  id: string;
  title: string;
  icon: string | null;
  type: string;
  snippet: string;
  at: number;
};

/** How many recent pages quick find remembers per workspace. */
export const MAX_QUICK_FIND_RECENTS = 20;

/** Default cap on rendered page rows (excluding the "create" row). */
export const DEFAULT_QUICK_FIND_MAX_RESULTS = 30;

/* ------------------------------------------------------------------ *
 * Pure helpers (unit-tested in `quick-find.test.ts`)
 * ------------------------------------------------------------------ */

/**
 * Record a visit and return a most-recent-first, de-duplicated, capped list.
 * A blank id is ignored (the list is still copied); a non-finite `now` is
 * coerced to `0`; the input list is never mutated.
 */
export function rememberVisit(
  list: readonly QuickFindRecent[] | null | undefined,
  row: { id: string; title: string; icon?: string | null; type: string; snippet?: string },
  now: number,
  limit: number = MAX_QUICK_FIND_RECENTS,
): QuickFindRecent[] {
  const source = Array.isArray(list) ? list : [];
  const cleaned = source.filter(
    (entry) => entry && typeof entry.id === "string" && entry.id.trim() !== "",
  );
  const id = typeof row.id === "string" ? row.id.trim() : "";
  if (!id) return cleaned;

  const next: QuickFindRecent = {
    id,
    title: row.title,
    icon: row.icon ?? null,
    type: row.type,
    snippet: row.snippet ?? "",
    at: Number.isFinite(now) ? now : 0,
  };
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : cleaned.length;
  return [next, ...cleaned.filter((entry) => entry.id !== id)].slice(0, cap);
}

/** Page id → recency rank (0 = most recent), for {@link orderRowsByRecents}. */
export function recentOrder(list: readonly QuickFindRecent[]): Map<string, number> {
  const order = new Map<string, number>();
  for (const [index, entry] of (Array.isArray(list) ? list : []).entries()) {
    if (entry && typeof entry.id === "string" && !order.has(entry.id)) {
      order.set(entry.id, index);
    }
  }
  return order;
}

/**
 * Promote recent rows ahead of the rest, preserving the recency order and
 * leaving every non-recent row in its incoming relative order. Pure and stable;
 * rows whose id is absent from `rank` keep their position behind the promoted
 * ones.
 */
export function orderRowsByRecents<T extends { id: string }>(
  rows: readonly T[],
  rank: ReadonlyMap<string, number>,
): T[] {
  if (rank.size === 0) return [...rows];
  const promoted = rows
    .filter((row) => rank.has(row.id))
    .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  if (promoted.length === 0) return [...rows];
  const promotedIds = new Set(promoted.map((row) => row.id));
  return [...promoted, ...rows.filter((row) => !promotedIds.has(row.id))];
}

/**
 * The muted breadcrumb above a row's title: the workspace, then real ancestor
 * titles when the search layer supplies them, otherwise the row type as a
 * single fallback segment (so a lone page still shows a path).
 */
export function resultBreadcrumb(
  row: QuickFindRow,
  workspaceSlug: string,
  locale: string,
): string[] {
  const parents = (row.parents ?? [])
    .map((parent) => (parent.title ?? "").trim() || t(locale, "untitled"))
    .filter(Boolean);
  if (parents.length > 0) return [workspaceSlug, ...parents];
  const typeLabel =
    row.type === "DATABASE" ? QUICK_FIND_COPY.databases : t(locale, "pages");
  return [workspaceSlug, typeLabel];
}

/**
 * The capped-list footer, or `null` when every result is already shown. The
 * copy is a single template with `{shown}` / `{total}` slots.
 */
export function showingFooter(shown: number, total: number): string | null {
  if (!Number.isFinite(total) || total <= shown) return null;
  return QUICK_FIND_COPY.showing
    .replace("{shown}", String(Math.max(0, shown)))
    .replace("{total}", String(total));
}

/** Map a remembered visit back to a renderable row. */
export function recentToRow(entry: QuickFindRecent): QuickFindRow {
  return {
    id: entry.id,
    title: entry.title,
    icon: entry.icon,
    type: entry.type,
    snippet: entry.snippet,
  };
}

/* ------------------------------------------------------------------ *
 * Persistence
 * ------------------------------------------------------------------ */

/** localStorage key holding this workspace's recently opened pages. */
function recentStorageKey(workspaceSlug: string): string {
  return `latent:quick-find:recent:${workspaceSlug}`;
}

/** Read the persisted recents, tolerating corrupt JSON / disabled storage. */
export function loadRecents(storageKey: string): QuickFindRecent[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(storageKey);
  } catch {
    return [];
  }
  if (!raw) return [];

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries: QuickFindRecent[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Partial<QuickFindRecent>;
      if (typeof record.id !== "string" || typeof record.title !== "string") continue;
      entries.push({
        id: record.id,
        title: record.title,
        icon: typeof record.icon === "string" ? record.icon : null,
        type: typeof record.type === "string" ? record.type : "PAGE",
        snippet: typeof record.snippet === "string" ? record.snippet : "",
        at: typeof record.at === "number" && Number.isFinite(record.at) ? record.at : 0,
      });
    }
    return entries.slice(0, MAX_QUICK_FIND_RECENTS);
  } catch {
    return [];
  }
}

/** Persist the recents, tolerating private mode / disabled storage. */
function saveRecents(storageKey: string, list: readonly QuickFindRecent[]): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(list));
  } catch {
    // No storage — the in-memory list still ranks this session.
  }
}

/* ------------------------------------------------------------------ *
 * Rendering helpers
 * ------------------------------------------------------------------ */

/**
 * Plain-text teaser for one quick-find row (MISSING_FEATURES §1): stored blocks
 * via `summarizeBlocks` when available, otherwise the result's snippet read as a
 * paragraph through `extractDescription` and truncated at a word boundary.
 */
function pageTeaser(
  content: { snippet?: string; blocks?: readonly SummaryBlock[] },
  maxLength: number,
): string {
  if (content.blocks && content.blocks.length > 0) {
    const summary = summarizeBlocks(content.blocks, { maxLength });
    if (summary) return summary;
  }
  const snippet = content.snippet ?? "";
  if (!snippet) return "";
  const described = extractDescription([{ type: "paragraph", text: snippet }]);
  return truncateAtWord(described ?? snippet, maxLength);
}

/** Title text with the *matched characters* emphasised (merged fuzzy ranges). */
function HighlightedTitle({ text, query }: { text: string; query: string }) {
  const ranges = highlightRanges(text, query);
  if (ranges.length === 0) return <>{text}</>;

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  ranges.forEach((range, index) => {
    if (range.start > cursor) nodes.push(text.slice(cursor, range.start));
    nodes.push(
      <mark key={index} className="rounded-xs bg-highlight px-0.5 text-highlight-fg">
        {text.slice(range.start, range.end)}
      </mark>,
    );
    cursor = range.end;
  });
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return <>{nodes}</>;
}

/** Teaser text with the active query highlighted via the shared `highlightSnippet`. */
function HighlightedText({ text, query }: { text: string; query: string }) {
  const match = highlightSnippet(text, query, text.length);
  if (!match) return <>{text}</>;
  const { text: excerpt, matchStart, matchEnd } = match;
  return (
    <>
      {excerpt.slice(0, matchStart)}
      <mark className="rounded-xs bg-highlight px-0.5 text-highlight-fg">
        {excerpt.slice(matchStart, matchEnd)}
      </mark>
      {excerpt.slice(matchEnd)}
    </>
  );
}

/* ------------------------------------------------------------------ *
 * Component
 * ------------------------------------------------------------------ */

/** Resolve open tabs against the same permission-filtered pages used for
 * search. Never trust a tab title or ID from another session's storage. */
export function tabMatches(ids: readonly string[], index: ReadonlyMap<string, PageTreeNode>): QuickFindRow[] {
  return [...new Set(ids)].flatMap(id => {
    const page = index.get(id);
    return page ? [{ id, title: page.title, icon: page.icon, type: page.type, snippet: "" }] : [];
  });
}

const NO_TABS: readonly string[] = [];
export function QuickFind({
  local = false,
  open,
  onOpenChange,
  workspaceId,
  workspaceSlug,
  workspaceName = workspaceSlug,
  teamspaces = [],
  locale,
  pages,
  pageId,
  onCommands,
  onLaunch,
  canCreate = true,
  openingTab = false,
  chatSearch=false,chatScope="all",
  openTabs = NO_TABS,
  openCreatedTab,
  openInTab,
  previewLength = DEFAULT_SUMMARY_LENGTH,
  maxResults = DEFAULT_QUICK_FIND_MAX_RESULTS,
}: {
  local?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  workspaceSlug: string;
  workspaceName?: string;
  teamspaces?: { id: string; name: string }[];
  locale: string;
  pages?: PageTreeNode[];
  pageId?: string | null;
  onCommands?: () => void;
  /** The macOS launcher returns a choice to its source window. */
  onLaunch?: (choice: CommandChoice) => void;
  canCreate?: boolean;
  openingTab?: boolean;chatSearch?:boolean;chatScope?:import("@/lib/chat-location").ChatScope;
  openTabs?: readonly string[];
  openCreatedTab?: (id: string) => void;
  openInTab?: (pageId: string) => void;
  /** Longest teaser shown per result, including the trailing ellipsis. */
  previewLength?: number;
  /** Most page rows rendered before the "showing N of M" footer appears. */
  maxResults?: number;
}) {
  const router = useRouter();
  const acceptPage = useContext(AppendCreatedPage);
  const [query, setQuery] = useState("");
  // Keep showing the last committed search while an IME is assembling
  // a character. Uncommitted readings must not queue database searches.
  const [beforeComposition, setBeforeComposition] = useState<string | null>(null);
  const [filters, setFilters] = useState<SearchFilters>(DEFAULT_SEARCH_FILTERS);
  const [response, setResponse] = useState<{ key: string; results: QuickFindRow[]; failed?: boolean } | null>(null);
  const [shortcut, setShortcut] = useState("");
  const creating = useRef(false);
  const [trash, setTrash] = useState<{ x: number; bottom: number } | null>(null);
  const trashEscape = useRef<() => boolean>(null);
  const [revision, refresh] = useState(0);
  const invalidate = () => { setResponse(null); refresh(n => n + 1); };
  const [recents, setRecents] = useState<QuickFindRecent[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [keySelection, setKeySelection] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const settingsKey = "latent:find-display:" + workspaceId;
  const [display, setDisplay] = useState(defaultFindDisplay);
  const [now, setNow] = useState(() => new Date());
  const l = (label: string) => desktopLabel(locale, label);
  const updateDisplay = (next: typeof display) => {
    setDisplay(next);
    if (onLaunch && display.preview !== next.preview) void requestCommand({action:"resize", preview:next.preview});
    try { localStorage.setItem(settingsKey, JSON.stringify(next)); } catch { /* session-only */ }
  };
  const restore = () => input.current?.focus({ preventScroll: true });
  const isMac = useIsMac();
  const term = (beforeComposition ?? query).trim();
  const filtered = isFiltered(filters);
  const [chatTab,setChatTab]=useState(chatSearch);
  const chats=chatSearch&&canCreate&&chatTab;
  const conversation=useChatResults(workspaceId,open&&chats,term,locale,chatScope);
  const searching = !!term || (!chats&&filtered);
  const key = JSON.stringify([workspaceId, term, filters]);
  const loading = chats?conversation.busy:searching && response?.key !== key;
  const byId = useMemo(() => new Map(pages?.map(page => [page.id, page])), [pages]);
  const recentKey = recentStorageKey(workspaceSlug);

  const standalone = !!onLaunch;
  const canCopyLink = chats || (!local && !standalone);
  useEffect(() => {
    if (!open || standalone) return;
    if (!nativeSearchAvailable()) return;
    let ignore = false;
    void requestCommand({ action:"get" })?.then(value => {
      const config = commandResponse(value);
      if (!ignore && config) setShortcut(commandKeyLabel(config.preferences.shortcut,true));
    });
    return () => {ignore=true;};
  },[open,standalone]);

  useEffect(() => {
    if (!open) return;
    setNow(new Date());
    let view=defaultFindDisplay;
    try { view=findDisplayPrefs(localStorage.getItem(settingsKey)); } catch { /* session-only */ }
    setDisplay(view);
    if (standalone) void requestCommand({action:"resize", preview:view.preview});
    const saved = loadRecents(recentKey);
    if (!pages) { setRecents(saved); return; }
    const visits = new Map<string, number>();
    try {
      const stored = JSON.parse(localStorage.getItem("notion:recent-pages:" + workspaceId) ?? "[]");
      if (Array.isArray(stored)) for (const row of stored) {
        if (typeof row?.pageId === "string" && Number.isFinite(row.visitedAt)) visits.set(row.pageId, row.visitedAt);
      }
    } catch { /* fall back to the visible tree */ }
    for (const page of saved) if (!visits.has(page.id)) visits.set(page.id, page.at);
    for (const page of pages) if (!visits.has(page.id)) visits.set(page.id, 0);
    const recent: QuickFindRecent[] = [];
    for (const [id, at] of [...visits].sort((a, b) => b[1] - a[1])) {
      const page = byId.get(id);
      if (page) recent.push({ id, at, title: page.title, type: page.type, icon: page.icon, snippet: "" });
      if (recent.length === MAX_QUICK_FIND_RECENTS) break;
    }
    setRecents(recent);
  }, [recentKey, settingsKey, workspaceId, pages, byId, open, standalone]);

  useEffect(() => {
    if (!open || !searching || chats || trash) return;
    let live = true;
    const timer = window.setTimeout(async () => {
      const outcome = await safeAction(() => quickFindAction(workspaceId, term, filters));
      if (!live) return;
      if (outcome.ok && Array.isArray(outcome.value)) setResponse({ key, results: outcome.value });
      else {
        setResponse({ key, results: [], failed: true });
        toast.error(!outcome.ok ? outcome.error : "error" in outcome.value ? outcome.value.error : "Could not search pages");
      }
    }, local ? 90 : 140);
    return () => { live = false; window.clearTimeout(timer); };
  }, [term, filters, key, searching, open, workspaceId, chats, revision, trash, local]);

  const resetSelection = () => {
    setKeySelection(false);
    setActiveIndex(0);
    setExpanded(false);
    listRef.current?.scrollTo({ top: 0 });
  };
  const cap = !expanded && Number.isFinite(maxResults) && maxResults > 0 ? Math.floor(maxResults) : Infinity;
  const history = useMemo(() => display.recent ? recents : [], [display.recent, recents]);
  const recentRank = useMemo(() => recentOrder(history.filter(row => row.at > 0)), [history]);
  const knownTabs = useMemo(() => tabMatches(openTabs, byId), [openTabs, byId]);
  const existing = useMemo(() => new Set(knownTabs.map(page => page.id)), [knownTabs]);
  const orderedRows = useMemo<QuickFindRow[]>(() => {
    if(chats)return conversation.rows;
    if (!searching) return history.map(recentToRow);
    // Keep type-ahead responsive while the content index is queried. Only the
    // same readable titles that feed the empty chooser can appear here.
    const hits: QuickFindRow[] = response?.key === key ? response.results : [];
    if (response?.key !== key && !filtered && pages) {
      const needle = term.toLowerCase();
      for (const page of pages) {
        if (!page.title.toLowerCase().includes(needle)) continue;
        hits.push({ ...page, updatedAt: page.updatedAt ? new Date(page.updatedAt).getTime() : undefined, snippet: "" });
        if (hits.length === 50) break;
      }
    }
    if (filters.order !== "relevance") return hits;
    const refined = refineByRelevance<QuickFindRow>(hits, term, {
      titleWeight: QUICK_FIND_TITLE_WEIGHT,
      getBody: row => row.snippet,
    });
    const jumps = filtered ? [] : searchDestinations(term, canCreate).map(route => ({
      id: "route:" + route.page, title: route.name, icon: null, type: "ROUTE", snippet: "", destination: route.page,
    }));
    return [...jumps, ...orderRowsByRecents(refined, recentRank)];
  }, [searching, history, pages, term, recentRank, response, key, filters.order, filtered, canCreate,chats,conversation.rows]);

  const shown = chats?orderedRows:orderedRows.slice(0, cap);
  const footer = chats?(conversation.next?l("Show more"):null):showingFooter(shown.length, orderedRows.length);
  const leading = !chats && canCreate && openingTab && !searching;
  const options: (FindAction | QuickFindRow)[] = [];
  if (leading) options.push("create", "ask");
  options.push(...shown);
  if (footer) options.push("expand");
  if (!chats&&canCreate && !leading) options.push("ask", "create");
  if(!chats)options.push("search");
  const noPages = !chats && !openingTab && searching && !shown.length;
  const failed = noPages && !loading && response?.failed;
  const rowCount = noPages ? 0 : options.length;
  const active = rovingTabIndex(activeIndex, rowCount);
  const selection = noPages ? undefined : options[active];
  const selected = typeof selection === "object" ? selection : undefined;
  const trail = (row: QuickFindRow) => {
    if (row.destination !== undefined) return workspaceName;
    const ancestors = breadcrumbFromIndex(byId, row.id).slice(0, -1);
    const path = ancestors.length ? ancestors.map(item => item.label)
      : row.parents?.length ? resultBreadcrumb(row, workspaceName, locale).slice(1) : [];
    const team = teamspaces.find(team => team.id === byId.get(row.id)?.teamspaceId);
    return [...(team ? [team.name] : []), ...path].join(" / ");
  };
  const visits = new Map(recents.map(item => [item.id, item.at]));
  const period = (option?: FindAction | QuickFindRow) => option && typeof option === "object"
    ? visitPeriod(visits.get(option.id) ?? 0, now) : null;
  const announcement = loading
    ? t(locale, "searching")
    : failed ? l("Could not search pages") : QUICK_FIND_COPY.results.replace("{n}", String(orderedRows.length));

  useEffect(() => {
    listRef.current
      ?.querySelector(`#${CSS.escape(optionId(active))}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const searchDeleted = () => {
    if (onLaunch) return onLaunch({kind:"route",path:searchHref("/trash",term)});
    // Match the sidebar popover even when the user resizes the sidebar.
    const anchor = document.getElementById("sidebar-more")?.getBoundingClientRect();
    setTrash(anchor?.width && anchor.left > 0 && anchor.top > 0
      ? { x: anchor.left, bottom: Math.max(10, window.innerHeight - anchor.top + 2) }
      : { x: 12, bottom: 12 });
  };
  const returnToSearch = () => {
    setTrash(null);
    requestAnimationFrame(restore);
  };

  const go = (row: QuickFindRow, separate = openingTab) => {
    if (!onLaunch) onOpenChange(false);
    if(row.type==="CHAT"){openChatTab(row.id,separate);return}
    if (row.destination !== undefined) {
      if (onLaunch) return onLaunch({ kind:"route",path:row.destination });
      router.push("/w/" + workspaceSlug + row.destination);
      return;
    }
    const next = rememberVisit(recents, { ...row, snippet: "" }, Date.now());
    setRecents(next);
    saveRecents(recentKey, next);
    if (onLaunch) return onLaunch({kind:"page",id:row.id,separate,created:false});
    if (separate && openInTab) openInTab(row.id);
    else router.push("/w/" + workspaceSlug + "/" + row.id);
  };

  const createNew = async () => {
    if (creating.current) return;
    creating.current = true;
    if (!onLaunch) {
      preloadEditor();
      onOpenChange(false);
    }
    const outcome = await safeAction(() => createPageAction({ workspaceId, parentId: null, title: term || undefined, returnTreeEntry: !onLaunch && !!acceptPage }), { retries: 0 });
    creating.current = false;
    if (!outcome.ok) return toast.error(outcome.error);
    const result = outcome.value;
    if ("error" in result) return toast.error(result.error);
    if (onLaunch) return onLaunch({kind:"page",id:result.id,separate:openingTab,created:true});
    if (result.entry) await acceptPage?.(result.entry);
    if (openingTab && openCreatedTab) openCreatedTab(result.id);
    else if (openingTab && openInTab) openInTab(result.id);
    else router.push("/w/" + workspaceSlug + "/" + result.id);
  };

  const pick = (index: number) => {
    const action = options[index];
    if (!action) return;
    if (typeof action === "object") return go(action);
    if (action === "expand") {
      if(chats){conversation.load();return}
      setActiveIndex(index);
      setExpanded(true);
      return;
    }
    if (action === "create") return void createNew();
    if (onLaunch) return onLaunch(action === "ask"
      ? { kind:"ask",prompt:term }
      : { kind:"route",path:searchHref("/search",term,null,filters) });
    onOpenChange(false);
    if (action === "ask") {
      if (openingTab && !term) return openChatTab(undefined, true);
      window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT, { detail: { prompt: term } }));
    } else {
      router.push(searchHref("/w/" + workspaceSlug + "/search", term, null, filters));
    }
  };

  const copyLink = async (row: QuickFindRow) => {
    const path = row.destination ?? ("/" + row.id);
    try {
      await navigator.clipboard.writeText(row.type==="CHAT"?chatLink(workspaceSlug,row.id):window.location.origin + "/w/" + workspaceSlug + path);
      toast.success(l("Link copied to clipboard"));
    } catch { toast.error(l("Could not copy link")); }
  };

  // Arrow/Home/End (wrapping) and PageUp/PageDown (one screenful, clamped) move
  // the controlled selection through the flat row order.
  const onListKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // Leave IME composition alone.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if(chatSearch&&(event.ctrlKey||event.metaKey)&&event.shiftKey&&["ArrowRight","ArrowLeft"].includes(event.key)){
      event.preventDefault();setChatTab(event.key==="ArrowRight");resetSelection();return;
    }
    const count = rowCount;
    if (count <= 0) return;
    const { key } = event;
    const mod = event.metaKey || event.ctrlKey;
    if (canCopyLink && mod && selected && (key.toLowerCase() === "l" || (event.shiftKey && key.toLowerCase() === "c"))) {
      event.preventDefault();
      void copyLink(selected);
      return;
    }
    if (
      key === "ArrowDown" ||
      key === "ArrowUp" ||
      key === "Home" ||
      key === "End" ||
      key === "PageDown" ||
      key === "PageUp"
    ) {
      event.preventDefault();
      setKeySelection(true);
      setActiveIndex(moveActiveIndex(active, key, count));
      return;
    }
    if (key === "Enter") {
      event.preventDefault();
      if ((mod || event.shiftKey) && selected) go(selected, true);
      else if (!loading || shown.length || active > 0) pick(active);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-label={trash ? t(locale,"trash") : openingTab ? desktopLabel(locale, "Open in new tab") : t(locale, "quickFind")}
        data-standalone={standalone || undefined}
        data-trash={trash ? "" : undefined}
        style={trash ? { left: "clamp(10px, " + trash.x + "px, 100vw - 424px)", bottom: "min(15dvh, " + trash.bottom + "px)" } : undefined}
        className="workspace-launcher desktop-finder p-0"
        overlayClassName="finder-overlay"
        data-preview={display.preview && !trash}
        data-searching={searching}
        data-key-selection={keySelection || undefined}
        onOpenAutoFocus={event => {
          event.preventDefault();
          input.current?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={event => {
          if (event.isComposing || event.keyCode === 229) { event.preventDefault(); return; }
          if (!trash) return;
          event.preventDefault();
          if (!event.isComposing && event.keyCode !== 229 && !trashEscape.current?.()) returnToSearch();
        }}
        onCloseAutoFocus={() => {
          setTrash(null);
          setBeforeComposition(null);
          setQuery(""); setFilters(DEFAULT_SEARCH_FILTERS); setResponse(null); resetSelection();
        }}>
        {trash ? <div className="finder-inner finder-trash">
          <SidebarTrash workspaceId={workspaceId} base={"/w/" + workspaceSlug} tree={pages ?? []} locale={locale}
            initialTerm={term} onBack={returnToSearch} escapeRef={trashEscape} onChanged={invalidate} close={() => onOpenChange(false)}/>
        </div> : <div className="finder-inner animate-rise">
          <div className="finder-input latent-search-field">
            <Search className="size-5 shrink-0 text-muted" />
            <input
              ref={input}
              maxLength={chats?240:1000}
              value={query}
              onCompositionStart={() => setBeforeComposition(query)}
              onCompositionEnd={(event) => {
                setQuery(event.currentTarget.value);
                setBeforeComposition(null);
              }}
              onChange={(event) => { setQuery(event.target.value); resetSelection(); }}
              onKeyDown={onListKeyDown}
              role="combobox"
              aria-expanded={!!rowCount}
              aria-controls={noPages ? undefined : "quick-find-list"}
              aria-activedescendant={!rowCount || active<0?undefined:optionId(active)}
              aria-label={chats?l("Search chat history…"):t(locale, "quickFindPlaceholder")}
              placeholder={chats?l("Search chat history…"):openingTab ? desktopLabel(locale, "Open in new tab…") : locale === "en" || locale.startsWith("zh") ? (locale.startsWith("zh") ? "在「" + workspaceName + "」中搜索或提问…" : "Search or ask a question in " + workspaceName + "…") : t(locale, "quickFindPlaceholder")}
              className="min-w-0 flex-1 bg-transparent text-base outline-none"
            />
            {loading && !noPages && <Loader2 className="h-4 w-4 animate-spin text-muted" />}
            {query && <button type="button" className="shell-icon finder-clear" aria-label={desktopLabel(locale, "Clear search")} onClick={() => {
              setBeforeComposition(null); setQuery(""); resetSelection(); input.current?.focus();
            }}><X /></button>}
            <button type="button" className="shell-icon finder-preview-toggle" onClick={() => {
              updateDisplay({ ...display, preview: !display.preview }); restore();
            }} aria-pressed={display.preview} aria-label={l("Page preview")} title={l("Page preview")}><PanelRight /></button>
            {!chats&&<button type="button" className="shell-icon" onClick={() => {
              updateDisplay({ ...display, filters: !display.filters }); restore();
            }} aria-pressed={display.filters} aria-label={l("Search filters")} title={l("Search filters")}>
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>
                <circle cx="10" cy="10" r="8.5" /><path d="M5.4 7.1h9.2M7 10h6m-4.3 2.9h2.6"/>
              </svg>
            </button>}
          </div>
          <div className="finder-toolbar">
          {chatSearch&&canCreate&&<div role="tablist" aria-label={l("Search")} className="finder-scopes">
            {["Pages",chatScope==="archived"?"Archived chats":chatScope==="agents"?"Agent chats":chatScope==="pinned"?"Pinned":"Chats"].map((key,i)=><button type="button" className="focus-ring" role="tab" key={key}
              aria-selected={chats===!!i} onClick={()=>{setChatTab(!!i);resetSelection();restore()}}>{l(key)}</button>)}
          </div>}
          {!chats&&display.filters && <QuickFindControls workspaceId={workspaceId} locale={locale} pages={pages ?? []} teamspaces={teamspaces}
            filters={filters} showCreators={canCreate} onChange={changes => { setFilters(changes); resetSelection(); }}
            restore={restore} />}
          </div>
          <div className="sr-only" role="status" aria-live="polite">{announcement}</div>
          {noPages ? loading ? <PendingPages preview={display.preview}/> :
            <div className="finder-empty">
              <strong>{l(failed ? "Could not search pages" : "No results")}</strong>
              {failed ? <button type="button" className="focus-ring" onClick={() => { invalidate(); restore(); }}>{l("Try again")}</button> : <>
                <span>{l("Some results may be in your deleted pages.")}</span>
                <button type="button" className="focus-ring" onPointerEnter={() => void SidebarTrash.preload()}
                  onFocus={() => void SidebarTrash.preload()} onClick={searchDeleted}>{l("Search deleted pages")}</button>
                {filtered && <button type="button" className="focus-ring" onClick={() => {
                  setFilters(DEFAULT_SEARCH_FILTERS); resetSelection(); restore();
                }}>{l("Clear filters")}</button>}
              </>}
            </div> :
          <div className="finder-panes">
            <div className="finder-results">
              {chats&&<div className="finder-period">{l(term?"Search results":"Recent threads")}</div>}
              {searching && !chats && <div className="finder-summary">
                <span>{l("Search results")} {loading ? "" : "(" + orderedRows.length + ")"}</span>
                <FindOrder value={filters.order} update={order => { setFilters({ ...filters, order }); resetSelection(); }}
                  locale={locale} restore={restore} />
              </div>}
              <div ref={listRef} id="quick-find-list" role="listbox" aria-label={t(locale, "quickFind")}
                className="scrollbar-thin overflow-y-auto">
                {!shown.length && (searching||chats) && (
                  <div className="px-3 py-6 text-center text-sm text-muted">
                    {loading ? t(locale, "searching") : t(locale, "noResultsDot")}
                  </div>
                )}
                {options.map((row, index) => {
                  const isActive = index === active;
                  const props = {
                    id: optionId(index), role: "option", "aria-selected": isActive,
                    onMouseMove: () => { if (keySelection) setKeySelection(false); if (!isActive) setActiveIndex(index); },
                    onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
                  };
                  if (typeof row === "string") {
                    const Icon = row === "ask" ? JarvisMark : row === "search" ? Search : row === "expand" ? CircleFadingPlus : File;
                    const label = row === "ask" ? openingTab && !term ? "New chat" : "Ask Jarvis"
                      : row === "search" ? "Search all pages" : row === "expand" ? "Show more results"
                      : leading ? "New page" : t(locale, "createNewPage");
                    return <div key={row} {...props} onClick={() => pick(index)} className="finder-option finder-action">
                      <Icon className="size-4 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{l(label)}{term && ["ask","create"].includes(row) ? " “" + term + "”" : ""}</span>
                      {row === "expand" && !chats && <span className="text-xs text-muted">{footer}</span>}
                      {isActive && <CornerDownLeft className="size-3.5 text-muted" />}
                    </div>;
                  }
                  if(row.type==="CHAT")return <div key={row.id} {...props} className="finder-option finder-chat" onClick={e=>go(row,e.ctrlKey||e.metaKey||e.shiftKey)}>
                    <FinderChatRow row={row} locale={locale}/>
                  </div>;
                  const title = row.title.trim() || t(locale, "untitled");
                  const teaser = searching && display.snippets && !filters.titleOnly ? pageTeaser(row, previewLength) : "";
                  const breadcrumb = trail(row);
                  const RouteIcon = row.destination === undefined ? null : destinations[row.destination as keyof typeof destinations];
                  const date = filters.order.startsWith("created") ? row.createdAt : row.updatedAt;
                  const section = !searching ? period(row) : null;
                  const current = row.id === pageId;
                  return (
                    <Fragment key={row.id}>
                      {section && section !== period(options[index - 1]) && (
                        <div className="finder-period">{l(section)}</div>
                      )}
                      <div {...props} data-detailed={searching || undefined} className="finder-option"
                        onClick={event => go(row, openingTab || event.metaKey || event.ctrlKey)}>
                        <span className="finder-icon">
                          {RouteIcon ? <RouteIcon className="size-4" /> : <PageGlyph icon={row.icon} type={row.type} />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="finder-title">
                            <span className="truncate"><HighlightedTitle text={row.destination !== undefined ? l(title) : title} query={term} /></span>
                            {searching && existing.has(row.id) && <small>{l(current ? "Current page" : "Switch to tab")}</small>}
                            {!searching && breadcrumb && <span className="finder-path truncate" title={breadcrumb}>— {breadcrumb}</span>}
                          </div>
                          {searching && (breadcrumb || date) && <div className="finder-info">
                            {breadcrumb && <span className="truncate" title={breadcrumb}>{breadcrumb}</span>}
                            {date ? <span className="shrink-0">{breadcrumb && "· "}{l(filters.order.startsWith("created") ? "Created" : "Edited")} {formatRelativeTime(date, { locale, style: "compact" })}</span> : null}
                          </div>}
                          {teaser && teaser.trim() !== title && <div className="finder-snippet"><HighlightedText text={teaser} query={term} /></div>}
                        </div>
                      </div>
                    </Fragment>
                  );
                })}
              </div>
            </div>
            {display.preview&&chats&&selected&&<ChatPreview key={selected.id+"-"+term} workspaceId={workspaceId} row={selected} term={term} locale={locale}
              copy={()=>void copyLink(selected)} open={()=>go(selected,true)}/>}
            {display.preview && !chats && selection && <QuickFindPreview selection={selection} node={selected && byId.get(selected.id)}
              trail={selected ? trail(selected) : workspaceName} locale={locale} term={term}
              copy={canCopyLink && selected ? () => void copyLink(selected) : undefined}
              open={() => selected ? go(selected, true) : pick(active)} />}
          </div>}
          <div className="find-key-hints">
            {noPages && !loading ? <>
              {canCreate && <button type="button" onClick={() => pick(options.indexOf("ask"))}><JarvisMark small className="size-4" />{l("Ask Jarvis")}</button>}
              {canCreate && <button type="button" onClick={() => pick(options.indexOf("create"))}><File size={14}/>{l("New page")}</button>}
              <button type="button" onClick={() => pick(options.indexOf("search"))}><Search size={14}/>{l("Search all pages")}</button>
            </> : <>
            {(openInTab || standalone) && <button type="button" disabled={!selected || selected.destination !== undefined}
              onClick={() => selected && go(selected, true)}>
              <kbd>{isMac ? "⌘ ↵" : "Ctrl ↵"}</kbd>{l("Open in new tab")}
            </button>}
            {canCopyLink && <button type="button" data-finder-copy="" disabled={!selected} onClick={() => selected && void copyLink(selected)}>
              <kbd>{isMac ? "⌘ L" : "Ctrl L"}</kbd>{l("Copy link")}
            </button>}
            </>}
            {onCommands && <button type="button" onClick={onCommands}>
              {!standalone && <kbd>{shortcut || (isMac ? "⇧ ⌘ K" : "Ctrl Shift K")}</kbd>}{l("Command Search")}
            </button>}
            <FinderOptions locale={locale} value={display} update={updateDisplay} restore={restore} />
          </div>
        </div>}
      </DialogContent>
    </Dialog>
  );
}
