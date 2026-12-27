"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDays, Check, ChevronDown, File, Loader2, Plus, SlidersHorizontal, UserRound } from "lucide-react";
import { desktopLabel } from "@/lib/desktop-locale";
import { defaultFindDisplay } from "@/lib/search-preview";
import { CalendarGrid, emptyRange, selectDay, type RangeSelection } from "@/components/ui/calendar-grid";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PageGlyph } from "@/components/page-glyph";
import {
  DEFAULT_SEARCH_FILTERS,
  SEARCH_ORDERS,
  isFiltered,
  searchDayRange,
  type SearchDate,
  type SearchFilters,
  type SearchOrder,
} from "@/lib/quick-find-filters";
import { searchAuthorsAction } from "@/server/actions/search";
import type { PageTreeNode } from "@/server/queries";

type Item = { id: string; name: string; icon?: string | null; type?: string };
type FilterName = "parents" | "authors" | "teams" | "date" | "more";

function localDay(value: number) {
  const date = new Date(value);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function FilterDate({ value, locale, apply }: {
  value?: SearchDate;
  locale: string;
  apply: (date?: SearchDate) => void;
}) {
  const label = (text: string) => desktopLabel(locale, text);
  const [field, setField] = useState<SearchDate["field"]>(value?.field ?? "updatedAt");
  const [month, setMonth] = useState(() => new Date(value?.from ?? Date.now()));
  const [hover, setHover] = useState<string | null>(null);
  const [range, setRange] = useState<RangeSelection>(() => value?.from !== undefined && value.until !== undefined
    ? { start: localDay(value.from), end: localDay(value.until - 1) } : emptyRange());

  const choose = (day: string) => {
    const next = selectDay(range, day);
    setRange(next);
    if (next.start && next.end) {
      const last = new Date(next.end + "T00:00:00");
      last.setDate(last.getDate() + 1);
      apply({ field, from: new Date(next.start + "T00:00:00").getTime(), until: last.getTime() });
    }
  };

  return <div className="w-[284px] p-1.5">
    <div className="mb-1 flex gap-1 border-b border-border pb-1">
      {(["updatedAt", "createdAt"] as const).map(key =>
        <button key={key} type="button" aria-pressed={field === key} onClick={() => {
          setField(key);
          if (value && field !== key) apply({ ...value, field: key });
        }} className="find-filter-option flex-1 justify-center aria-pressed:bg-surface-2">
          {label(key === "updatedAt" ? "Last edited" : "Created")}
        </button>)}
    </div>
    {([1, 7, 30] as const).map(days =>
      <button key={days} type="button" className="find-filter-option w-full" onClick={() => apply(searchDayRange(days, field))}>
        {label(days === 1 ? "Today" : "Last " + days + " days")}
      </button>)}
    <div className="my-1 border-t border-border" />
    <CalendarGrid year={month.getFullYear()} month={month.getMonth()} locale={locale}
      today={localDay(Date.now())} value={range} hover={hover} onHoverDay={setHover}
      onShiftMonth={step => setMonth(new Date(month.getFullYear(), month.getMonth() + step, 1))}
      onSelectDay={choose} />
    <button type="button" className="find-filter-option mt-1 w-full text-muted" onClick={() => apply()}>{label("Clear date")}</button>
  </div>;
}

function FilterList({ title, items, selected, toggle, locale, person }: {
  locale: string;
  title: string;
  items: Item[] | null;
  selected: string[];
  toggle: (id: string) => void;
  person: boolean;
}) {
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);
  const options = items?.filter(item => item.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 100) ?? [];
  const current = Math.min(index, options.length - 1);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector("[data-current]")?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return <div>
    <div className="border-b border-border p-1">
      <input className="h-7 w-full px-1.5 text-sm outline-none" autoFocus value={q}
        aria-label={title} placeholder={title} onChange={event => { setQ(event.target.value); setIndex(0); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || !options.length) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setIndex((current + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
          } else if (event.key === "Enter" && options[current]) {
            event.preventDefault();
            toggle(options[current].id);
          }
        }} />
    </div>
    <div ref={list} className="scrollbar-thin mt-1 max-h-60 overflow-y-auto">
      {!items && <Loader2 aria-label="Loading" className="m-2 size-4 animate-spin text-muted" />}
      {items && !options.length && <p className="p-2 text-sm text-muted">{desktopLabel(locale, "No matches")}</p>}
      {options.map((item, i) =>
        <button key={item.id} type="button" aria-pressed={selected.includes(item.id)}
          className="find-filter-option w-full" data-current={i === current || undefined}
          onMouseMove={() => setIndex(i)} onMouseDown={event => event.preventDefault()} onClick={() => toggle(item.id)}>
          {person ? <UserRound className="size-4 text-muted" /> : <PageGlyph icon={item.icon} type={item.type} />}
          <span className="min-w-0 flex-1 truncate text-left">{item.name || desktopLabel(locale, "Untitled")}</span>
          {selected.includes(item.id) && <Check className="size-4 text-accent" />}
        </button>)}
    </div>
  </div>;
}

export function QuickFindControls({ filters, onChange, pages, teamspaces, workspaceId, locale, showCreators, restore }: {
  workspaceId: string;
  filters: SearchFilters;
  onChange: (filters: SearchFilters) => void;
  pages: PageTreeNode[];
  teamspaces: Item[];
  locale: string;
  showCreators: boolean;
  restore: () => void;
}) {
  const [open, setOpen] = useState<FilterName | null>(null);
  const l = (text: string) => desktopLabel(locale, text);
  const [authors, setAuthors] = useState<Item[] | null>(null);

  useEffect(() => {
    if (!showCreators || open !== "authors" || authors) return;
    let live = true;
    searchAuthorsAction(workspaceId).then(rows => {
      if (live) setAuthors(rows);
    }, () => { if (live) setAuthors([]); });
    return () => { live = false; };
  }, [open, authors, workspaceId, showCreators]);

  const update = (changes: Partial<SearchFilters>) => onChange({ ...filters, ...changes });
  const filter = (id: FilterName, label: string, active: boolean, render: () => ReactNode) => (
    <Popover open={open === id} onOpenChange={visible => setOpen(prev => visible ? id : prev === id ? null : prev)}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={label} data-applied={active || undefined} title={label} className="find-filter">
          {id === "more" ? <Plus /> : id === "date" ? <CalendarDays /> : id === "parents" ? <File /> : id === "authors" ? <UserRound /> : null}
          <span className="truncate">{label}</span>{id !== "more" && <ChevronDown />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={label} onCloseAutoFocus={event => {
        event.preventDefault();
        if (!open || open === id) restore();
      }} className="find-filter-menu scrollbar-thin w-auto min-w-56 max-w-[320px] overflow-y-auto p-1">
        {open === id && render()}
      </PopoverContent>
    </Popover>
  );
  const list = (id: "parents" | "authors" | "teams", label: string, title: string, items: () => Item[] | null) => {
    const selected = filters[id];
    return filter(id, l(label) + (selected.length ? " · " + selected.length : ""), !!selected.length, () => (
      <FilterList title={l(title)} locale={locale} selected={selected} items={items()} person={id === "authors"}
        toggle={value => update({
          [id]: selected.includes(value) ? selected.filter(item => value !== item) : [...selected, value],
        })} />
    ));
  };
  const date = filters.date;
  const hint = date?.from !== undefined && date.until !== undefined
    ? new Date(date.from).toLocaleDateString(locale, { month: "short", day: "numeric" }) + " – " +
      new Date(date.until - 1).toLocaleDateString(locale, { month: "short", day: "numeric" }) : l("Date");

  const dateMenu = () => <FilterDate value={date} locale={locale}
    apply={date => { update({ date }); setOpen(null); }} />;

  return <div className="finder-filters" role="group" aria-label={l("Search filters")}>
    <button type="button" className="find-filter" aria-pressed={filters.titleOnly} onClick={() => {
      update({ titleOnly: !filters.titleOnly }); restore();
    }}><span aria-hidden className="finder-letter">Aa</span>{l("Title only")}</button>
    {showCreators && list("authors", "Created by", "Search creators", () => authors)}
    {list("parents", "In", "Find a page", () => pages.map(page => ({ id: page.id, name: page.title, icon: page.icon, type: page.type })))}
    {teamspaces.length > 0 && list("teams", "Teamspace", "Search teamspaces", () => teamspaces)}
    {date ? filter("date", hint, true, dateMenu) : filter("more", l("Filter"), false, dateMenu)}
    {isFiltered(filters) && <button type="button" className="find-filter" onClick={() => {
      onChange(DEFAULT_SEARCH_FILTERS);
      restore();
    }}>{l("Clear")}</button>}
  </div>;
}

export function FindOrder({ value, update, restore, locale }: {
  value: SearchOrder;
  update: (value: SearchOrder) => void;
  restore: () => void;
  locale: string;
}) {
  const [open, setOpen] = useState(false);
  const l = (text: string) => desktopLabel(locale, text);
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button className="find-filter" aria-label={l("Sort")} title={l(SEARCH_ORDERS[value])} type="button">
        <span className="truncate">{l(SEARCH_ORDERS[value])}</span><ChevronDown />
      </button>
    </PopoverTrigger>
    <PopoverContent align="end" onCloseAutoFocus={event => { event.preventDefault(); restore(); }}
      className="find-filter-menu w-auto min-w-56 p-1">
      {(Object.keys(SEARCH_ORDERS) as SearchOrder[]).map(key =>
        <button className="find-filter-option w-full" type="button" key={key} aria-pressed={key === value}
          onClick={() => { update(key); setOpen(false); }}>
          <span className="flex-1 text-left">{l(SEARCH_ORDERS[key])}</span>
          {key === value && <Check className="size-4 text-accent" />}
        </button>)}
    </PopoverContent>
  </Popover>;
}

type Display = typeof defaultFindDisplay;
const preferenceNames = { preview: "Page preview", filters: "Search filters", snippets: "Show matching content", recent: "Recently visited" };

export function FinderOptions({ value, update, locale, restore }: {
  value: Display;
  update: (settings: Display) => void;
  locale: string;
  restore: () => void;
}) {
  const l = (text: string) => desktopLabel(locale, text);
  return <Popover>
    <PopoverTrigger asChild>
      <button className="shell-icon" title={l("Search settings")} aria-label={l("Search settings")} type="button">
        <SlidersHorizontal />
      </button>
    </PopoverTrigger>
    <PopoverContent align="end" side="top" className="find-filter-menu w-60 p-1" onCloseAutoFocus={event => {
      event.preventDefault(); restore();
    }}>
      {(Object.keys(preferenceNames) as (keyof Display)[]).map(key =>
        <button key={key} type="button" role="switch" aria-checked={value[key]}
          onClick={() => update({ ...value, [key]: !value[key] })} className="find-filter-option w-full">
          <span className="flex-1 text-left">{l(preferenceNames[key])}</span><span className="finder-switch" />
        </button>)}
    </PopoverContent>
  </Popover>;
}
