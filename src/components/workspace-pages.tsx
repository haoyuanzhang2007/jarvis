"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { MAX_RECENT_PAGES, recordVisit, type RecentPage } from "@/lib/recent-pages";
import type { MeetingEventView } from "@/components/sidebar-meetings";
import type { PageTreeNode } from "@/server/queries";

// The layout has already scoped the tree to this viewer. Keeping lookups here
// also lets existing page links follow renames without rewriting note content.
export const AppendCreatedPage = createContext<((page: PageTreeNode) => Promise<void>) | null>(null);
export const ConfirmedPageTitle = createContext<((id: string, title: string) => void) | null>(null);
export const WorkspacePages = createContext<ReadonlyMap<string, PageTreeNode>>(new Map());
export function useWorkspacePages() {
  return useContext(WorkspacePages);
}


/** localStorage key holding one workspace's most-recent-first visit log. */
const recentStorageKey = (workspaceId: string) =>
  `notion:recent-pages:${workspaceId}`;

/** Narrow one parsed storage entry to a `RecentPage` without trusting disk. */
function isRecentEntry(value: unknown): value is RecentPage {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.pageId === "string" && typeof entry.visitedAt === "number"
  );
}

/**
 * Load a workspace's persisted visit log, tolerating absent, blocked
 * (private mode) or corrupt storage by falling back to an empty history.
 */
function readRecent(workspaceId: string): RecentPage[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(recentStorageKey(workspaceId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries: unknown[] = parsed;
    return entries.filter(isRecentEntry).slice(0, MAX_RECENT_PAGES);
  } catch {
    return [];
  }
}

type HomeContext = {
  workspaceId?: string;
  viewId?: string | null;
  visits: RecentPage[];
  meetings: MeetingEventView[];
  openTickets: number;
  returnTo: string;
  contentPath: string;
  openInTab?: (pageId: string, blockId?: string, viewId?: string) => void;
  openInPeek?: (pageId: string, viewId?: string) => void;
  inDocumentPeek?: boolean;
};

const RecentVisits = createContext<HomeContext>({ visits: [], meetings: [], openTickets: 0, returnTo: "", contentPath: "" });

// Committing the visit log after a navigation should not redraw the open
// table, its cells, or the other database embedded in a peek.
const ViewLocation = createContext<Pick<HomeContext, "viewId" | "inDocumentPeek">>({});
export const useViewLocation = () => useContext(ViewLocation);

export function VisitHistory({ viewId, pageId, workspaceId, meetings, openTickets, workspacePath, contentPath, openInTab, openInPeek, children }: {
  viewId?: string | null;
  workspacePath: string | null;
  openInTab: (pageId: string, blockId?: string, viewId?: string) => void;
  openInPeek?: (pageId: string, viewId?: string) => void;
  contentPath: string;
  pageId: string | null;
  workspaceId: string;
  meetings: MeetingEventView[];
  openTickets: number;
  children: ReactNode;
}) {
  const [returnTo, setReturnTo] = useState("");
  useEffect(() => {
    if (workspacePath) {
      setReturnTo(workspacePath + window.location.search + window.location.hash);
      return;
    }
    // A hard reload inside settings can remove the page from the underlying
    // route. Keep its return address while navigating subpages, even if Next
    // replaces this history entry. The settings frame validates it on use.
    const previous = window.history.state?.settingsFrom;
    if (typeof previous === "string" && previous.startsWith("/w/"))
      setReturnTo(current => current || previous);
  }, [workspacePath, viewId]);
  const [visits, setVisits] = useState<RecentPage[]>([]);
  useEffect(() => {
    setVisits(readRecent(workspaceId));
  }, [workspaceId]);
  useEffect(() => {
    if (!pageId) return;
    const now = Date.now();
    setVisits(previous => recordVisit(previous, pageId, now));
  }, [pageId, workspaceId]);
  useEffect(() => {
    if (!visits.length) return;
    try { localStorage.setItem(recentStorageKey(workspaceId), JSON.stringify(visits)); }
    catch { /* The in-memory list still works. */ }
  }, [visits, workspaceId]);
  const location = useMemo(() => ({ viewId }), [viewId]);
  return <RecentVisits.Provider value={{ workspaceId, visits, meetings, openTickets, returnTo, contentPath, openInTab, openInPeek, viewId }}>
    <ViewLocation.Provider value={location}>{children}</ViewLocation.Provider>
  </RecentVisits.Provider>;
}

export const useRecentVisits = () => useContext(RecentVisits);

/** A side database has independent URL and view selection inside the same workspace. */
export function PeekVisits({ viewId, children }: { viewId: string | null; children: ReactNode }) {
  const current = useRecentVisits();
  const location = useMemo(() => ({ viewId, inDocumentPeek: true }), [viewId]);
  return <RecentVisits.Provider value={{ ...current, ...location }}>
    <ViewLocation.Provider value={location}>{children}</ViewLocation.Provider>
  </RecentVisits.Provider>;
}
