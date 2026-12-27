"use client";

import { startTransition, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useViewLocation } from "@/components/workspace-pages";
import { resolveViewId, sameViews, viewHref } from "@/lib/database-navigation";
import { safeAction } from "@/lib/actions-client";
import { changeViewTabsAction } from "@/server/actions/database";
import type { DBView } from "./database-types";

/** The URL wins over device history. A view link never changes permissions.
 * Replace only the view parameter, leaving a panel or AI thread untouched. */
export function useViewNavigation(
  workspaceSlug: string, databasePageId: string, views: readonly DBView[], locale: string,
  reset: () => void, inlineKey?: string, initialViewId?: string,
) {
  const router = useRouter();
  const { viewId:requested, inDocumentPeek } = useViewLocation();
  const viewId = inlineKey ? null : requested;
  const key = "latent:active-view:" + databasePageId + (inlineKey ? ":"+inlineKey : "");
  const [order, setOrder] = useState<string[] | null>(null);
  const [removing, setRemoving] = useState<DBView | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const ids = useMemo(() => views.map(view => view.id), [views]);
  const ordered = order && sameViews(order, ids)
    ? order.map(id => views.find(view => view.id === id)!) : views;
  const validRequest = viewId && ids.includes(viewId) ? viewId : null;
  const [local, setLocal] = useState<string | null>(validRequest);
  const activeId = resolveViewId(ids, validRequest, local && ids.includes(local) ? local : initialViewId ?? null);
  const active = views.find(view => view.id === activeId);
  const zh = locale.startsWith("zh");

  useEffect(() => {
    try {
      if (validRequest) localStorage.setItem(key, validRequest);
      setLocal(validRequest || localStorage.getItem(key));
    } catch { /* Storage is optional. Direct links still work. */ }
  }, [key, validRequest]);

  const changeUrl = useCallback((id: string) => {
    if (inlineKey) return;
    const url = new URL(window.location.href);
    const param = inDocumentPeek ? "pv" : "v";
    if ((!url.pathname.endsWith("/" + databasePageId) && !url.pathname.includes("/peek/")) ||
      url.searchParams.get(param) === id) return;
    if (!inDocumentPeek) url.searchParams.delete("fill");
    url.searchParams.set(param, id);
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [databasePageId, inDocumentPeek, inlineKey]);
  useEffect(() => {
    if (local && ids.includes(local) && !viewId && ids[0] !== local) changeUrl(local);
  }, [local, viewId, ids, changeUrl]);

  const select = (id: string) => {
    reset();
    setSettingsOpen(false);
    // A first visit may suspend on the renderer. Let React keep the
    // previous view until the new view and its URL can commit together.
    startTransition(() => {
      setLocal(id);
      changeUrl(id);
    });
    try { localStorage.setItem(key, id); } catch { /* Private mode */ }
  };
  const copy = async (view: DBView) => {
    try {
      await navigator.clipboard.writeText(window.location.origin + viewHref(workspaceSlug, databasePageId, view.id));
      toast.success(zh ? "已复制视图链接" : "Link to view copied");
    } catch {
      toast.error(zh ? "无法复制链接" : "Could not copy the link.");
    }
  };

  const save = async (change: Parameters<typeof changeViewTabsAction>[1]) => {
    const result = await safeAction(() => changeViewTabsAction(databasePageId, change), { retries: 0 });
    const failure = !result.ok ? result.error : "error" in result.value ? result.value.error : null;
    if (failure) toast.error(failure);
    router.refresh();
    return !failure;
  };
  const reorder = async (next: string[]) => {
    if (order || !sameViews(ids, next) || next.every((id, i) => id === ids[i])) return;
    setOrder(next);
    if (!await save({ kind: "order", ids: next, previous: ids })) setOrder(null);
  };
  useEffect(() => {
    if (order && (!sameViews(order, ids) || order.every((id, index) => id === ids[index]))) setOrder(null);
  }, [ids, order]);

  const confirmRemove = async () => {
    if (!removing || views.length < 2) return;
    const target = removing;
    setRemoving(null);
    const index = ids.indexOf(target.id);
    if (index < 0 || !await save({ kind: "remove", id: target.id })) return;
    if (target.id === activeId) select(ids[index + 1] ?? ids[index - 1]);
    toast.success(zh ? "已删除视图" : "View deleted");
  };

  return { active, ordered, select, reorder, copy, removing, setRemoving, confirmRemove,
    settingsOpen, setSettingsOpen, reordering: order !== null };
}

