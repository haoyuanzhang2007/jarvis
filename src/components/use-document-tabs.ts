"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { toast } from "sonner";
import {
  closeSlots, duplicateSlot, editGroup, emptyStrip, groupColors, moveSlot, parseStrip,
  putInGroup, reopenSlot, selectSlot, togglePinned, visitSlot,
  type CloseMode, type DocumentSlot, type Strip, type TabGroup,
} from "@/lib/document-tabs";
import { tabLocation } from "@/lib/workspace-tabs";
import { desktopLabel } from "@/lib/desktop-locale";
import { invokeShell } from "@/lib/runtime-mode";
import type { PageTreeNode } from "@/server/queries";

function tabStore() {
  // A detached window owns a session-local strip. Refresh keeps its tabs but
  // closing it must not change the strip restored on the next main launch.
  const label = isTauri() ? getCurrentWindow().label : window.name;
  return label.startsWith("latent-page-") ? window.sessionStorage : window.localStorage;
}
const freshKey = () => crypto.randomUUID();
const slotFor = (state: Strip) => state.tabs.find(t => t.key === state.active);

/** Both the sidebar and a detachable tab use the same workspace-only native
 * command. A failed popup must leave the source tab where it was. */
export async function openDocumentWindow(href: string, locale: string) {
  try {
    const call = invokeShell("open_page_window", { path: href });
    if (call) {
      if (await call !== true) throw new Error("Window unavailable");
    } else {
      const win = window.open("about:blank", "latent-page-" + freshKey(), "popup,width=1120,height=760");
      if (!win) throw new Error("Popup blocked");
      win.opener = null;
      win.location.replace(href);
    }
    return true;
  } catch {
    toast.error(desktopLabel(locale, "Could not open a new window"));
    return false;
  }
}

export function useDocumentTabs({
  workspaceId, pages, pageId, viewId, pagePrefix, locale,
}: {
  workspaceId: string;
  pages: ReadonlyMap<string, PageTreeNode>;
  pageId: string | null;
  viewId: string | null;
  pagePrefix: string;
  locale: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<Strip>(emptyStrip);
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const storageKey = "notion:page-tabs:" + workspaceId;
  const hydrated = useRef<string | null>(null);
  const openingPage = useRef<string | null>(null);
  const route = useRef<string | null>(null);
  const strip = useMemo(() => {
    const tabs = state.tabs.filter(t => pages.has(t.pageId));
    return tabs.length === state.tabs.length ? state : { ...state, tabs };
  }, [state, pages]);
  const groups = useMemo(() => [...new Map(strip.tabs.flatMap(slot =>
    slot.group ? [[slot.group.id, slot.group] as const] : [])).values()], [strip.tabs]);

  useEffect(() => {
    const initial = hydrated.current !== storageKey;
    const current = JSON.stringify([pageId, viewId]);
    if (!initial && current === route.current) return;
    route.current = current;
    let saved: Strip | undefined;
    if (initial) {
      hydrated.current = storageKey;
      openingPage.current = null;
      try { saved = parseStrip(tabStore().getItem(storageKey), pages); }
      catch { saved = emptyStrip; }
    }
    if (!pageId) {
      setState(previous => ({ ...(saved ?? previous), active: null }));
      return;
    }
    const separate = initial || pageId === openingPage.current;
    openingPage.current = null;
    const entry = { key: freshKey(), pageId, viewId: viewId ?? undefined, visitedAt: Date.now() };
    setState(previous => {
      const base = saved ?? previous;
      const current = slotFor(base);
      // Opening the assistant from a document keeps that document available
      // when leaving full screen, including after a reload.
      const keepDocument = !!pages.get(pageId)?.assistant && !!current && !pages.get(current.pageId)?.assistant;
      return visitSlot(base, entry, separate || keepDocument);
    });
  }, [storageKey, pages, pageId, viewId]);

  const previousKey = useRef<string | null>(null);
  useEffect(() => {
    // The first render on a workspace switch still contains the previous strip.
    if (previousKey.current !== storageKey) { previousKey.current = storageKey; return; }
    try {
      tabStore().setItem(storageKey, JSON.stringify(strip.tabs.map(t =>
        t.key === strip.active ? { ...t, active: true } : t)));
    } catch { /* memory only */ }
  }, [storageKey, strip.tabs, strip.active]);

  const hrefForTab = useCallback((id: string, viewId?: string) => {
    const node = pages.get(id);
    let view = viewId;
    if (!view && node?.type === "DATABASE") {
      try { view = localStorage.getItem("latent:active-view:" + id) ?? undefined; }
      catch { /* View history is optional. */ }
    }
    return tabLocation(pagePrefix, node ?? { id }, view);
  }, [pages, pagePrefix]);

  const openInTab = useCallback((id: string, blockId?: string, viewId?: string) => {
    if (!pages.has(id)) return;
    if (pageId === id && !blockId && !viewId) {
      const fresh = freshKey();
      setState(prev => prev.active ? duplicateSlot(prev, prev.active, fresh) : prev);
      return;
    }
    if (pageId !== id) openingPage.current = id;
    router.push(hrefForTab(id, viewId) + (blockId ? "#" + encodeURIComponent(blockId) : ""));
  }, [pageId, hrefForTab, pages, router]);

  const apply = useCallback((next: Strip, refresh = false) => {
    const target = slotFor(next);
    setState(next);
    if (next.active !== strip.active) {
      const location = target ? hrefForTab(target.pageId, target.viewId) : pagePrefix.slice(0, -1);
      if (location !== window.location.pathname + window.location.search) router.push(location);
    }
    if (refresh) router.refresh();
  }, [router, hrefForTab, pagePrefix, strip.active]);
  const select = useCallback((key: string) => apply(selectSlot(strip, key)), [apply, strip]);
  const close = useCallback((key: string, mode: CloseMode = "current") =>
    apply(closeSlots(strip, key, mode)), [strip, apply]);
  const reopen = useCallback(() => apply(reopenSlot(strip, pages)), [strip, apply, pages]);

  const openWindow = async (slot: DocumentSlot) => {
    const opened = await openDocumentWindow(hrefForTab(slot.pageId, slot.viewId), locale);
    if (opened) close(slot.key);
  };
  const createGroup = (slot: DocumentSlot) => {
    const id = freshKey();
    const color = groupColors.find(color => !groups.some(group => group.color === color)) ?? "gray";
    setState(putInGroup(strip, slot.key, { id, name: "", color, collapsed: false }));
    setEditingGroup(id);
  };
  const tabs = useMemo(() => strip.tabs.map(entry => ({ entry, node: pages.get(entry.pageId)! })), [strip.tabs, pages]);
  return {
    tabs, strip, active: strip.active, groups, editingGroup, setEditingGroup,
    openingPage, hrefForTab, openInTab, select, close, reopen, openWindow, createGroup,
    canReopen: strip.closed.some(item => pages.has(item.slot.pageId)),
    refresh: (key: string) => apply(selectSlot(strip, key), true),
    duplicate: (key: string) => apply(duplicateSlot(strip, key, freshKey())),
    pin: (key: string) => setState(togglePinned(strip, key)),
    changeGroup: (id: string, patch?: Partial<Omit<TabGroup,"id">>) =>
      setState(current => editGroup(current, id, patch)),
    group: (key: string, group?: TabGroup) => setState(putInGroup(strip, key, group)),
    move: (key: string, target: string) => setState(moveSlot(strip, key, target)),
  };
}

export type DocumentTabs = ReturnType<typeof useDocumentTabs>;
