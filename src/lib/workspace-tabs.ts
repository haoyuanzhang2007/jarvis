import { assistantHref, type AssistantPage } from "./chat-location";
import { MAX_RECENT_PAGES, type RecentPage } from "./recent-pages";

/** Return the tab strip in display order. A visit never sorts the strip. */
export function visitTab(
  tabs: readonly RecentPage[],
  previous: string | null,
  entry: RecentPage,
  openSeparately: boolean,
): RecentPage[] {
  const existing = tabs.findIndex((tab) => tab.pageId === entry.pageId);
  if (existing >= 0)
    return tabs.map((tab, i) => (i === existing ? entry : tab));
  const current = tabs.findIndex((tab) => tab.pageId === previous);
  if (!openSeparately && current !== -1)
    return tabs.map((tab, i) => (i === current ? entry : tab));
  return [...tabs, entry].slice(-MAX_RECENT_PAGES);
}

export function moveTab(
  tabs: RecentPage[],
  id: string,
  to: string,
): RecentPage[] {
  const index = tabs.findIndex((item) => item.pageId === id);
  const target = tabs.findIndex((item) => item.pageId === to);
  if (index < 0 || target < 0 || index === target) return tabs;
  const result = tabs.slice();
  result.splice(target, 0, ...result.splice(index, 1));
  return result;
}

export function adjacentTab(
  ids: string[],
  current: string | null,
  step: number,
) {
  if (!ids.length) return null;
  const active = current ? ids.indexOf(current) : -1;
  if (active < 0) return step > 0 ? ids[0] : ids.at(-1)!;
  return ids[(active + step + ids.length) % ids.length];
}

export type TabPreferences = {
  startup: "home" | "last";
  preview: boolean;
  autoHide: boolean;
  search: boolean;
};

export function parseTabPreferences(value: string | null): TabPreferences {
  const defaults: TabPreferences = {
    startup: "home",
    preview: true,
    autoHide: false,
    search: true,
  };
  try {
    const prefs = JSON.parse(value ?? "{}");
    return {
      startup: prefs?.startup === "last" ? "last" : "home",
      preview: prefs?.preview !== false,
      autoHide: prefs?.autoHide === true,
      search: prefs?.search !== false,
    };
  } catch {
    return defaults;
  }
}

export const landingPageKey = (workspaceId: string, userId: string) =>
  "latent:landing-page:" + workspaceId + ":" + userId;

/** Never navigate to a path, hash or query string from localStorage.
 * Validate the MRU id against the current user's live workspace tree. */
export function lastActivePage(
  entries: string | null,
  allowed: ReadonlyMap<string, unknown>,
) {
  try {
    const rows = JSON.parse(entries ?? "null");
    if (!Array.isArray(rows)) return null;
    for (const row of rows) {
      if (typeof row?.pageId === "string" && allowed.has(row.pageId))
        return row.pageId as string;
    }
  } catch {
    /* Invalid history opens Home. */
  }
  return null;
}

/** Keep a database on the selected view when switching between tabs.
 * A stale or cross-database saved view must not reach the destination. */
export function tabLocation(
  prefix: string,
  page: { id: string; assistant?: AssistantPage; views?: readonly { id: string }[] },
  view?: string | null,
) {
  if(page.assistant)return assistantHref(prefix,page.assistant);
  const valid = view && page.views?.some((v) => v.id === view);
  return (
    prefix +
    encodeURIComponent(page.id) +
    (valid ? "?v=" + encodeURIComponent(view) : "")
  );
}
