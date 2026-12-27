"use client";

import { ChevronRight, FolderRoot, Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { PageGlyph } from "./page-glyph";
import { useRecentVisits } from "./workspace-pages";
import { destinationRows, pageDestinations } from "@/lib/move-picker";
import { desktopLabel } from "@/lib/desktop-locale";
import { breadcrumbFromIndex } from "@/lib/breadcrumb";
import type { PageTreeNode } from "@/server/queries";

export function PageMovePicker({ pages, pageId, locale, move }: {
  pages: readonly PageTreeNode[];
  pageId: string;
  locale: string;
  move: (id: string | null) => void;
}) {
  const {visits} = useRecentVisits();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [active, setActive] = useState(0);
  const [limit, setLimit] = useState(64);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const l = (text: string) => desktopLabel(locale, text);
  const index = useMemo(() => pageDestinations(pages, pageId), [pageId, pages]);
  const rows = useMemo(() => destinationRows(index, visits.map(v => v.pageId), expanded, query), [index, visits, expanded, query]);
  const current = Math.min(rows.length, active);
  const selected = rows[current];
  const toggle = (id: string) => {
    setExpanded(value => {
      const next = new Set(value);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current]);

  return <div className="page-move-picker">
    <div className="action-search"><Search aria-hidden />
      <input ref={input} type="text" placeholder={l("Move page to…")} aria-label={l("Move page to…")}
        role="combobox" aria-expanded aria-controls={id} aria-activedescendant={id + current}
        onChange={event => {
          setQuery(event.target.value); setActive(0); setLimit(64); setExpanded(new Set());
          list.current?.scrollTo({top:0});
        }} value={query}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          const {key} = event;
          if (key === "Enter") {
            if (!selected && !rows.length && query.trim()) return;
            move(selected?.node.id ?? null);
          } else if (key === "ArrowDown" || key === "ArrowUp") {
            setActive((current + (key === "ArrowDown" ? 1 : rows.length)) % (rows.length + 1));
          } else if (key === "Escape" && query) {
            setQuery(""); setActive(0); setExpanded(new Set());
          } else if (!query && key === "ArrowRight" && selected?.expandable) {
            if (selected.expanded) setActive(current + 1);
            else toggle(selected.node.id);
          } else if (!query && key === "ArrowLeft" && selected) {
            if (selected.expanded) toggle(selected.node.id);
            else if (selected.depth > 0) setActive(rows.findIndex(row => row.node.id === selected.node.parentId));
          } else return;
          event.preventDefault();
          event.stopPropagation();
        }} />
    </div>
    <div className="move-label">{l(query ? "Search results" : "Suggested")}</div>
    <div ref={list} className="move-targets scrollbar-thin" id={id} role="listbox" aria-label={l("Move to")}
      onScroll={e => {
        const host = e.currentTarget;
        if (host.scrollTop + host.clientHeight >= host.scrollHeight - 50 && rows.length > limit) setLimit(limit + 64);
      }}>
      {!rows.length && <p>{l("No matches")}</p>}
      {rows.slice(0, Math.max(limit,current+1)).map(({ node, depth, expandable, expanded }, i) => (
        <div key={node.id} role="option" id={id + i} aria-selected={current === i}
          onMouseDown={e => e.preventDefault()} onClick={() => move(node.id)}
          onMouseMove={() => setActive(i)} style={{ paddingInlineStart: Math.min(depth,7) * 15 + 6 }}
          title={breadcrumbFromIndex(index.byId,node.id).map(v => v.label).join(" / ")}>
          {expandable ? <button type="button" tabIndex={-1} aria-label={l(expanded ? "Collapse" : "Expand")}
            aria-expanded={expanded} onClick={e => { e.stopPropagation(); toggle(node.id); }}>
            <ChevronRight />
          </button> : <span className="w-5 shrink-0" />}
          <PageGlyph icon={node.icon} type={node.type} />
          <span className="min-w-0 truncate">{node.title || l("Untitled")}</span>
          {query && node.parentId && <small className="truncate">{index.byId.get(node.parentId)?.title}</small>}
        </div>
      ))}
    </div>
    <button className="move-to-root" role="option" id={id+rows.length} type="button" aria-selected={current === rows.length}
      onMouseMove={()=>setActive(rows.length)} onClick={() => move(null)}>
      <FolderRoot />{l("Top level")}
    </button>
  </div>;
}
