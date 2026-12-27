"use client";

import { JarvisMark } from "@/components/brand/jarvis-mark";
import { ArrowUpRight, Link2, Paperclip, Search, SquarePen } from "lucide-react";
import { useEffect, useState } from "react";
import { safeAction } from "@/lib/actions-client";
import { formatObjectPosition } from "@/lib/cover-position";
import { desktopLabel } from "@/lib/desktop-locale";
import { coverCss, decodeCover } from "@/lib/page-cover";
import { useIsMac } from "@/lib/use-is-mac";
import { t } from "@/lib/i18n";
import type { PreviewLine } from "@/lib/search-preview";
import type { PageTreeNode } from "@/server/queries";
import { getSearchPreviewAction } from "@/server/actions/pages";
import { PageGlyph } from "./page-glyph";
import type { QuickFindRow } from "./quick-find";

function Lines({ id, locale }: { id: string; locale: string }) {
  const [lines, setLines] = useState<PreviewLine[] | null>();
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(async () => {
      const result = await safeAction(() => getSearchPreviewAction(id), { retries: 0 });
      if (live) setLines(result.ok ? result.value : null);
    }, 115);
    return () => { live = false; window.clearTimeout(timer); };
  }, [id]);
  if (lines === undefined) return (
    <div className="finder-skeleton" aria-busy>
      {Array.from({ length: 9 }, (_, i) => <i key={i} />)}
    </div>
  );
  if (lines === null) return <p className="text-muted">{desktopLabel(locale, "Preview unavailable")}</p>;
  return <div className="finder-lines">{lines.map(({ kind, text }, i) =>
    kind === "attachment" && text === "Table"
      ? <div className="finder-table" key={i}><div>{desktopLabel(locale, text)}</div></div>
      : <p key={i} data-kind={kind}>
      {kind === "attachment" && <Paperclip aria-hidden />}
      {kind === "attachment" ? desktopLabel(locale, text) : text}
    </p>)}</div>;
}

export type FindAction = "create" | "ask" | "expand" | "search";

export function QuickFindPreview({ selection, trail, node, locale, copy, open, term }: {
  selection: QuickFindRow | FindAction;
  trail: string;
  node?: PageTreeNode;
  locale: string;
  copy?: () => void;
  open: () => void;
  term: string;
}) {
  const mac = useIsMac();
  const row = typeof selection === "object" ? selection : null;
  const Icon = selection === "create" ? SquarePen : selection === "ask" ? JarvisMark : Search;
  const cover = decodeCover(node?.coverUrl ?? null);
  const image = cover && (cover.value.type === "gradient" || /^\/(?!\/)/.test(cover.value.url ?? ""))
    ? coverCss(cover.value) : undefined;
  const label = (text: string) => desktopLabel(locale, text);
  const title = row ? row.title.trim() || t(locale, "untitled")
    : label(selection === "create" ? "Create a new page" : selection === "ask" ? "Start a new chat"
    : selection === "expand" ? "Show more results" : "Search all pages");
  const page = row && row.destination === undefined;
  return (
    <aside aria-label={label("Page preview")} className="finder-preview">
      {row && <div className="finder-preview-actions">
        {copy && <button type="button" title={label("Copy link")} aria-label={label("Copy link")} onClick={copy}><Link2 /></button>}
        <button type="button" title={label(page ? "Open in new tab" : "Select")} aria-label={label(page ? "Open in new tab" : "Select")} onClick={open}><ArrowUpRight /></button>
      </div>}
      <div className="finder-preview-scroll scrollbar-thin" key={row ? row.id : String(selection)}>
        <div className="finder-cover" style={{ backgroundImage: image, backgroundPosition: cover ? formatObjectPosition(cover.position) : undefined }} />
        <div className="finder-preview-body">
          {row?.icon ? <PageGlyph icon={row.icon} type={row.type} /> : !page ? <Icon aria-hidden /> : null}
          {selection === "create" && !term && <div className="finder-shortcut-preview">{mac ? "⌘ N" : "Ctrl N"}</div>}
          {trail && <div className="finder-preview-path truncate">{selection === "ask" ? label("Jarvis") + " / " + label("New chat") :
            selection === "create" ? trail + " / " + label("New page") : trail}</div>}
          <h3>{title}</h3>
          {page && row.type === "DATABASE" ? <div className="finder-views">
            {node?.views?.length ? node.views.map(v => <span key={v.id}>{v.name}</span>) : label("Database")}
          </div> : page ? <Lines id={row.id} locale={locale} /> :
            !row && <p>{term || label(selection === "create" ? "Start with a blank page." :
            selection === "ask" ? "Ask Jarvis anything…" : "Find pages by title or content.")}</p>}
          {(selection === "create" || selection === "ask") && <div className="finder-example-lines" aria-hidden>
            <i /><i /><i /><i /><i />
          </div>}
        </div>
      </div>
    </aside>
  );
}
