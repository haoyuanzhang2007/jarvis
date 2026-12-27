"use client";

import { JarvisMark } from "@/components/brand/jarvis-mark";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { Check, ChevronDown, File, Layers, Loader2, Search, Table, X } from "lucide-react";
import { searchHref, type SearchPageType } from "@/lib/live-search";
import { DEFAULT_SEARCH_FILTERS, isFiltered, type SearchFilters } from "@/lib/quick-find-filters";
import { desktopLabel } from "@/lib/desktop-locale";
import { t } from "@/lib/i18n";
import { OPEN_CHAT_EVENT } from "./topbar/chat-bridge";
import { useRecentVisits, useWorkspacePages } from "./workspace-pages";
import { FindOrder, QuickFindControls } from "./quick-find-controls";
import { SearchResults, type SearchRow } from "./search-results";
import { PageGlyph } from "./page-glyph";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

const DEBOUNCE_MS = 200;
const kinds = [
  { value: null, label: "All types", Icon: Layers },
  { value: "page", label: "Pages", Icon: File },
  { value: "database", label: "Databases", Icon: Table },
] as const;

/** The server owns visibility, ranking and paging. While a replacement route
 * is in flight, never attach stale rows to a newer input or filter. */
export function LiveSearchInput({
  workspaceId, slug, initialQuery, type, locale, showCreators, teamspaces,
  readable, filters, initialHref, initial, nextOffset,
}: {
  workspaceId: string;
  slug: string;
  initialQuery: string;
  type: SearchPageType | null;
  locale: string;
  showCreators: boolean;
  teamspaces: { id: string; name: string }[];
  readable: string[] | null;
  filters: SearchFilters;
  initialHref: string;
  initial: SearchRow[];
  nextOffset: number | null;
}) {
  const router = useRouter();
  // Intercepted panels change the browser location while Search stays mounted.
  // Never apply its query or filter changes to the panel route.
  const pathname = "/w/" + slug + "/search";
  const active = usePathname() === pathname;
  const [value, setValue] = useState(initialQuery);
  const [criteria, setCriteria] = useState(filters);
  const [kind, setKind] = useState(type);
  const [choosing, setChoosing] = useState(false);
  const [composing, setComposing] = useState(false);
  const [pending, startTransition] = useTransition();
  const [instant, setInstant] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const current = useRef(initialHref);
  const requested = useRef(new Set<string>());
  const lastSent = useRef(initialHref);
  const l = (text: string) => desktopLabel(locale, text);
  const href = searchHref(pathname, value, kind, criteria);
  const searched = Boolean(initialQuery || type || isFiltered(filters));
  const busy = href !== initialHref || pending;
  const restore = () => field.current?.focus({ preventScroll: true });
  const { visits } = useRecentVisits();
  const index = useWorkspacePages();
  const allowed = useMemo(() => readable && new Set(readable), [readable]);
  const pages = useMemo(() => Array.from(index.values()).filter(page => !allowed || allowed.has(page.id)), [index, allowed]);

  useEffect(() => {
    if (current.current === initialHref) return;
    current.current = initialHref;
    // An older navigation can finish after typing has resumed. Only a link
    // from elsewhere (e.g. another search from ⌘K) should replace the draft.
    if (requested.current.delete(initialHref)) return;
    lastSent.current = initialHref;
    requested.current.clear();
    setValue(initialQuery); setCriteria(filters); setKind(type);
  }, [initialHref, initialQuery, filters, type]);

  useEffect(() => {
    if (!active) {
      lastSent.current = current.current;
      return;
    }
    if (composing || lastSent.current === href) return;
    const timer = window.setTimeout(() => {
      lastSent.current = href;
      const sent = requested.current;
      sent.add(href);
      if (sent.size > 20) sent.delete(sent.values().next().value ?? "");
      setInstant(false);
      startTransition(() => router.replace(href, { scroll: false }));
    }, instant ? 0 : DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [active, composing, href, instant, router]);

  const update = (next: SearchFilters) => { setCriteria(next); setInstant(true); };
  const changeType = (next: SearchPageType | null) => {
    setKind(next); setChoosing(false); setInstant(true); restore();
  };
  const clear = () => {setValue(""); setInstant(true); restore();};
  const focusResult = () => document.querySelector<HTMLAnchorElement>(".tool-search [data-search-hit]")?.focus();
  const recent = visits.flatMap(({pageId}) => {
    const page = index.get(pageId);
    return page && (!allowed || allowed.has(pageId)) ? [page] : [];
  }).slice(0,8);

  return <>
    <form method="GET" className="full-search-field" role="search"
      onSubmit={event => {
        event.preventDefault();
        if (composing) return;
        if (href !== initialHref) setInstant(true);
        else if (!pending) focusResult();
      }}>
      {[...new URLSearchParams(href.split("?")[1])].filter(([name]) => name !== "q").map(([name,val],i) =>
        <input key={i} type="hidden" name={name} value={val} />)}
      <Search aria-hidden/>
      <input name="q" ref={field} value={value} autoFocus maxLength={1000}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={event => {setValue(event.currentTarget.value); setComposing(false);}}
        onChange={event => {setValue(event.target.value); setInstant(false);}}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === "Escape" && value) { event.preventDefault(); clear(); }
          if (event.key === "ArrowDown" && !busy) { event.preventDefault(); focusResult(); }
        }}
        aria-label={t(locale, "searchTitlesAndContent")} aria-busy={busy || undefined}
        placeholder={t(locale,"searchTitlesAndContent")} data-testid="workspace-search-input"/>
      {busy && <Loader2 className="animate-spin" aria-label={t(locale,"searching")}/>}
      {!!value && <button type="button" className="shell-icon focus-ring" aria-label={l("Clear search")} onClick={clear}><X/></button>}
      {value.trim() && showCreators && <button type="button" className="full-search-ask focus-ring" aria-label={l("Ask Jarvis")} onClick={() =>
        window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT,{detail:{prompt:value.trim()}}))}>
        <JarvisMark small className="size-4" />{l("Ask Jarvis")}
      </button>}
    </form>
    <div className="full-search-controls">
      <Popover open={choosing} onOpenChange={setChoosing}>
        <PopoverTrigger asChild>
          <button className="find-filter" type="button" aria-label={l("Type")} data-applied={!!kind||undefined}>
            <Layers/>{l(kinds.find(item => item.value === kind)?.label ?? "Type")}<ChevronDown/>
          </button>
        </PopoverTrigger>
        <PopoverContent className="find-filter-menu w-48 p-1" onCloseAutoFocus={e => {e.preventDefault(); restore();}}>
          {kinds.map(({value,label,Icon}) =>
            <button className="find-filter-option w-full" key={label} type="button" aria-pressed={kind === value}
              onClick={() => changeType(value)}>
              <Icon size={16}/>{l(label)}{kind === value && <Check size={15} className="ms-auto"/>}
            </button>)}
        </PopoverContent>
      </Popover>
      <QuickFindControls workspaceId={workspaceId} filters={criteria} onChange={update} locale={locale}
        pages={pages} teamspaces={teamspaces} showCreators={showCreators} restore={restore}/>
      <FindOrder value={criteria.order} update={order => update({...criteria,order})} restore={restore} locale={locale}/>
    </div>
    {busy ? <div className="full-search-pending" role="status">
      <span className="sr-only">{t(locale,"searching")}</span>
      {[58,74,46,62].map(width => <i key={width} style={{width:width+"%"}}/>)}
    </div> : searched ?
      <SearchResults key={initialHref} workspaceId={workspaceId} slug={slug} query={initialQuery} locale={locale}
        initial={initial} nextOffset={nextOffset} scope={{type,filters}} clearScope={() => {
          setCriteria(DEFAULT_SEARCH_FILTERS); changeType(null);
        }}/> : recent.length > 0 ? <div className="full-search-recent">
          <h2>{t(locale,"recent")}</h2>
          {recent.map(row => <Link href={"/w/"+slug+"/"+row.id} prefetch={false} key={row.id} className="focus-ring" data-search-hit>
            <PageGlyph icon={row.icon} type={row.type}/><span className="truncate">{row.title || t(locale,"untitled")}</span>
          </Link>)}
        </div> : <div className="full-search-blank">
          <Search aria-hidden/><p>{t(locale,"searchTitlesAndContent")}</p>
        </div>}
  </>;
}
