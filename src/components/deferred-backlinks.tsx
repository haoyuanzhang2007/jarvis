"use client";

import { lazyClient } from "@/components/ui/lazy-client";
import { useEffect, useState, type ComponentProps } from "react";
import type { PageReferences } from "@/server/backlinks";
import { AtSign, CornerUpLeft, RotateCcw } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { t } from "@/lib/i18n";

type BacklinksProps = ComponentProps<typeof import("@/components/backlinks").Backlinks>;

const Backlinks = lazyClient(
  () => import("@/components/backlinks").then((mod) => mod.Backlinks),
  () => <div className="notion-skeleton m-2 h-8 rounded" aria-busy />,
);

function countLabel(locale: string, count: number, linked: boolean) {
  if (locale.startsWith("zh")) return `${count} 个${linked ? "反向链接" : "未链接提及"}`;
  if (locale === "en") return `${count} ${linked ? "backlink" : "unlinked mention"}${count === 1 ? "" : "s"}`;
  return `${count} ${t(locale, linked ? "backlinks" : "unlinkedMentions")}`;
}

/** Only the trigger is needed at page load. Defer the list until it opens. */
export function DeferredBacklinks(props: BacklinksProps) {
  const [open, setOpen] = useState(false);
  const linked = props.items.length;
  const count = linked || props.unlinked?.length || 0;
  if (props.loading || (!count && !props.error && !props.showEmpty)) return null;
  const Icon = props.error ? RotateCcw : linked ? CornerUpLeft : AtSign;
  const label = props.error ? t(props.locale, "backlinks") : countLabel(props.locale, count, !!linked);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="document-backlinks focus-ring" title={label}>
          <Icon aria-hidden size={16} strokeWidth={1.8} />
          <span className="truncate">{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={label} align="start" sideOffset={5}
        className="reference-popover overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          // Keep the first link from looking selected on pointer open.
          event.preventDefault();
          const panel = event.currentTarget as HTMLElement;
          (panel.querySelector("input") ?? panel).focus({ preventScroll: true });
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input,li a"));
          if (!rows.length) return;
          const i = rows.indexOf(document.activeElement as HTMLElement);
          const forward = event.key === "ArrowDown";
          event.preventDefault();
          event.stopPropagation();
          rows[i < 0 ? (forward ? 0 : rows.length - 1) : (i + (forward ? 1 : -1) + rows.length) % rows.length].focus();
        }}
      >
        <Backlinks {...props} onFollow={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

// Do not compete with the editor, or scan an entire library for every page
// passed over during rapid tab changes. Every refresh checks permissions and
// the current title again. No per-page cache survives leaving the document.
export function LocalBacklinks({ workspaceId, workspaceSlug, locale, pageId, readAt }: {
  workspaceId: string;
  workspaceSlug: string;
  locale: string;
  pageId: string;
  readAt: number;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<PageReferences | null>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // A hard navigation can start before WebKit unmounts the page. Don't
    // start a new request in the outgoing document during that interval.
    const cancel = () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted && signal.aborted) setAttempt(value => value + 1);
    };
    const detach = () => {
      window.removeEventListener("beforeunload", cancel);
      window.removeEventListener("pagehide", cancel);
    };
    const timer = window.setTimeout(async () => {
      if (signal.aborted) return;
      try {
        const response = await fetch("/api/desktop/references", {
          headers: { "x-latent-workspace": workspaceId, "x-latent-page": pageId },
          cache: "no-store", signal,
        });
        const data: PageReferences | null = response.ok ? await response.json() : null;
        if (!signal.aborted) setResult(data);
      } catch {
        if (!signal.aborted) setResult(null);
      } finally {
        detach();
      }
    }, 120);
    window.addEventListener("beforeunload", cancel);
    window.addEventListener("pagehide", cancel);
    window.addEventListener("pageshow", resume);
    return () => {
      detach();
      window.removeEventListener("pageshow", resume);
      cancel();
    };
  }, [workspaceId, pageId, readAt, attempt]);

  if (result === undefined) return null;
  return (
    <DeferredBacklinks
      pageId={pageId}
      items={result?.linked ?? []}
      unlinked={result?.unlinked}
      locale={locale}
      workspaceSlug={workspaceSlug}
      error={result ? null : t(locale, "somethingWentWrong")}
      onRetry={() => setAttempt(previous => previous + 1)}
    />
  );
}
