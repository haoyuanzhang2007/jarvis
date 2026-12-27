"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { ChevronsRight, Maximize2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useSurfaceTransition } from "./ui/use-surface-transition";
import { desktopLabel } from "@/lib/desktop-locale";
import { liveEditors } from "@/lib/live-pages";
import { waitForPageSave } from "@/lib/page-save";
import { tabLocation } from "@/lib/workspace-tabs";
import type { PageTreeNode } from "@/server/queries";
import { lazyClient } from "./ui/lazy-client";
import PageSkeleton from "./page-skeleton";
import { useSplitPane } from "./split-pane";
import { PeekVisits } from "./workspace-pages";

const PageMirror = lazyClient(() => import("./page-mirror").then(m => m.PageMirror), PageSkeleton);
export function DocumentPeek({ page, slug, locale, children, same, active, activate }: {
  page: PageTreeNode;
  slug: string;
  locale: string;
  children: ReactNode;
  same: boolean;
  active: boolean;
  activate: () => void;
}) {
  const { outer, width, handle } = useSplitPane(locale);
  const previous = useRef<HTMLElement | null>(null);
  const router = useRouter();
  const query = useSearchParams();
  const viewId = query.get("pv");
  const [exiting, setExiting] = useState(false);
  const l = (label: string) => desktopLabel(locale, label);
  useLayoutEffect(() => {
    previous.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const element = outer.current;
    element?.querySelector<HTMLElement>(".peek-close")?.focus({ preventScroll: true });
    return () => {
      const prior = previous.current;
      if (prior?.isConnected && element?.contains(document.activeElement)) prior.focus({ preventScroll: true });
    };
  }, [outer]);
  const busy = useRef(false);
  const leave = useCallback(async (expand = false) => {
    if (busy.current) return;
    busy.current = true;
    const editor = liveEditors.get(page.id);
    try {
      if (editor && !editor.editor.isDestroyed && editor.pending() && !await editor.flush()) {
        throw new Error();
      }
      await waitForPageSave(page.id);
    } catch {
      busy.current = false;
      toast.error(desktopLabel(locale, "Could not save changes"));
      return;
    }
    const el = outer.current;
    if (!el?.isConnected) return;
    if (expand && !same) {
      router.replace(tabLocation("/w/" + slug + "/", page, viewId ?? undefined));
      return;
    }
    setExiting(true);
  }, [locale, outer, page, router, same, slug, viewId]);
  useSurfaceTransition(outer, exiting ? "close" : null, () => router.back());
  useEffect(() => {
    function handle(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented ||
        document.querySelector('[role=menu],[role=dialog]:not([data-state=closed]),[role=listbox],.db-peek,.action-popover,.tippy-box')) return;
      if (event.target instanceof Element && event.target.closest(".assistant-dock,.sidebar-view,.document-tools[open]")) return;
      event.preventDefault();
      void leave();
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [leave]);

  return <aside ref={outer} aria-label={l("Page preview")} className="document-peek" data-current={active}
    data-state={exiting ? "closing" : "open"} data-mirror={same || undefined}
    style={{ width: (same ? 100 - width : width) + "%" }}
    onFocusCapture={activate} onPointerDownCapture={activate}>
    <div className="document-peek-tools">
      <button className="shell-icon focus-ring peek-close" aria-label={l("Close side peek")}
        title={l("Close side peek") + "  Esc"} onClick={() => void leave()}><ChevronsRight/></button>
      <button className="shell-icon focus-ring" aria-label={l("Expand to full page")}
        title={l("Expand to full page")} onClick={() => void leave(true)}><Maximize2/></button>
    </div>
    {handle}
    <div className="workspace-main peek-scroll scrollbar-thin" data-route="document" data-document-active={active}>
      {same ? <PageMirror id={page.id} title={page.title} slug={slug} locale={locale}/>
        : <PeekVisits viewId={viewId}>{children}</PeekVisits>}
    </div>
  </aside>;
}
