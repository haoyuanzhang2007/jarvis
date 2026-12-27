"use client";

import Link from "next/link";
import { createPortal } from "react-dom";
import { CalendarPlus, ChevronDown, ChevronLeft, ChevronRight, CalendarDays, Search } from "lucide-react";
import { useOptimistic, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { PageGlyph } from "@/components/page-glyph";
import { CalendarGrid, calendarMonthLabel } from "@/components/ui/calendar-grid";
import { EmptyState } from "@/components/ui/empty-state";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { t } from "@/lib/i18n";
import { dayIndex, dayKey, localDay, putOnDays, dateEqual, type DateEdit, type ScheduleConfig } from "@/lib/calendar-schedule";
import { MS_PER_DAY } from "@/lib/calendar-multiday";
import { readStoredDate, type StoredDate } from "@/lib/date-draft";
import type { DBProperty, DBRow } from "./database-types";
import { CardField } from "./card-field";

export type ScheduleProps = {
  toolbar?: HTMLElement | null;
  locale: string;
  workspaceSlug: string;
  properties: DBProperty[];
  rows: DBRow[];
  valueFor: (row: DBRow, propertyId: string) => unknown;
  computedFor?: (row: DBRow, property: DBProperty) => string | undefined;
  colorOf?: (row: DBRow) => string | null;
  hidden?: Record<string, boolean>;
  schedule?: ScheduleConfig;
  onScheduleChange?: (patch: ScheduleConfig) => void;
  onReschedule?: (rowId: string, changes: DateEdit[]) => Promise<boolean>;
  onAddDay?: (propertyId: string, day: string) => void;
  onAddDate?: () => void;
  loading?: boolean;
};

export function scheduleProperties(properties: DBProperty[], schedule: ScheduleConfig = {}) {
  const dates = properties.filter(p => p.type === "DATE" && !p.config?.primary);
  const start = dates.find(p => p.id === schedule.propertyId) ?? dates[0];
  const end = dates.find(p => p.id === schedule.endPropertyId && p.id !== start?.id);
  return { start, end, dates };
}

type Change = { rowId: string; changes: DateEdit[] };

export function useSchedule(props: ScheduleProps) {
  const [pending, transition] = useTransition();
  const [staged, preview] = useOptimistic<Change[], Change>([], (state, next) => [...state, next]);
  const [notice, announce] = useState("");
  const zh = props.locale.startsWith("zh");
  const submit = (row: DBRow, changes: DateEdit[]) => {
    const action = props.onReschedule;
    if (!action || row.locked || changes.every(change => dateEqual(change.before, change.after))) return;
    transition(async () => {
      preview({rowId: row.id, changes});
      try {
        if (await action(row.id, changes)) {
          announce((row.title || t(props.locale, "untitled")) + (zh ? " 的日期已更新" : " rescheduled"));
        }
      } catch {
        toast.error(t(props.locale, "saveFailed"));
      }
    });
  };
  const value = (row: DBRow, property: DBProperty): StoredDate | null => {
    for (let i = staged.length - 1; i >= 0; i--) {
      if (staged[i].rowId !== row.id) continue;
      const field = staged[i].changes.find(change => change.propertyId === property.id);
      if (field) return field.after;
    }
    return readStoredDate(props.valueFor(row, property.id));
  };
  return { submit, pending, notice, value, ...scheduleProperties(props.properties, props.schedule) };
}

export function DateJump({ anchor, locale, jump, children }: {
  anchor: number; locale: string; jump: (day: number) => void; children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(anchor);
  const current = new Date(anchor * MS_PER_DAY);
  const active = new Date(month * MS_PER_DAY);
  const go = (day: number) => { jump(day); setOpen(false); };
  return (
    <Popover open={open} onOpenChange={next => { setOpen(next); if (next) setMonth(anchor); }}>
      <PopoverTrigger asChild>
        {children ?? <button type="button" className="db-schedule-month focus-ring">
          {calendarMonthLabel(current.getUTCFullYear(), current.getUTCMonth(), locale)}<ChevronDown size={14} />
        </button>}
      </PopoverTrigger>
      <PopoverContent className="db-date-jump" align={children ? "end" : "start"}>
        <CalendarGrid locale={locale} year={active.getUTCFullYear()} month={active.getUTCMonth()}
          today={dayKey(localDay())} value={{ start: dayKey(anchor), end: dayKey(anchor) }}
          onShiftMonth={delta => setMonth(Math.floor(Date.UTC(active.getUTCFullYear(), active.getUTCMonth() + delta, 1) / MS_PER_DAY))}
          onToday={() => go(localDay())} onSelectDay={day => go(dayIndex(day))} />
      </PopoverContent>
    </Popover>
  );
}

export function DateNav({ locale, unit, move, today }: {
  locale: string; unit: string; move: (amount: number) => void; today: () => void;
}) {
  const zh = locale.startsWith("zh");
  return (
    <div className="db-schedule-nav">
      <button type="button" className="focus-ring" onClick={() => move(-1)} aria-label={(zh ? "上一" : "Previous ") + unit}>
        <ChevronLeft size={17} />
      </button>
      <button type="button" className="focus-ring" onClick={today}>{t(locale, "todayWord")}</button>
      <button type="button" className="focus-ring" onClick={() => move(1)} aria-label={(zh ? "下一" : "Next ") + unit}>
        <ChevronRight size={17} />
      </button>
    </div>
  );
}

export function Unscheduled({ rows, locale, workspaceSlug, attribute, schedule, toolbar }: {
  toolbar?: HTMLElement | null;
  rows: DBRow[]; locale: string; workspaceSlug: string; attribute: DBProperty;
  schedule?: (row: DBRow, changes: DateEdit[]) => void;
}) {
  const zh = locale.startsWith("zh");
  const [query, search] = useState("");
  const [cap, setCap] = useState(50);
  const [open, toggle] = useState(false);
  const keyword = query.trim().toLowerCase();
  const list = open ? (keyword ? rows.filter(row => row.title.toLowerCase().includes(keyword)) : rows) : [];
  if (!rows.length) return null;
  const label = zh ? "无日期" : "No date";
  const assign = (row: DBRow, day: number) => {
    const after = putOnDays(null, {start: day, end: day});
    if (after) schedule?.(row, [{ propertyId: attribute.id, before: null, after }]);
  };
  const menu = (
    <Popover open={open} onOpenChange={next => { toggle(next); if (!next) { search(""); setCap(50); } }}>
      <PopoverTrigger asChild>
        <button type="button" className="db-schedule-none focus-ring">{label} ({rows.length})<ChevronDown size={12} /></button>
      </PopoverTrigger>
      <PopoverContent align="end" className="db-unscheduled" aria-label={label}>
        {rows.length > 5 && <label><Search size={15} /><input type="search" value={query} placeholder={t(locale, "search")}
          aria-label={t(locale, "search")} onChange={e => { search(e.currentTarget.value); setCap(50); }} /></label>}
        {!list.length && <p>{zh ? "无匹配页面" : "No matching pages"}</p>}
        {list.slice(0, cap).map(row => {
          const title = row.title || t(locale, "untitled");
          return (
            <div key={row.id}>
              <Link prefetch={false} href={`/w/${workspaceSlug}/${row.id}`} className="focus-ring"><PageGlyph icon={row.icon} /><span>{title}</span></Link>
              {schedule && !row.locked && <>
                <button type="button" className="focus-ring" onClick={() => assign(row, localDay())}
                  aria-label={zh ? `将 ${title} 安排到今天` : `Schedule ${title} today`}>{t(locale, "todayWord")}</button>
                <DateJump anchor={localDay()} locale={locale} jump={day => assign(row, day)}>
                  <button type="button" className="focus-ring" aria-label={zh ? `安排 ${title}` : `Schedule ${title}`}><CalendarPlus size={15} /></button>
                </DateJump>
              </>}
            </div>
          );
        })}
        {list.length > cap && <button type="button" className="db-unscheduled-more focus-ring"
          onClick={() => setCap(n => n + 50)}>{t(locale,"loadMore")}</button>}
      </PopoverContent>
    </Popover>
  );
  return toolbar ? createPortal(menu, toolbar) : menu;
}

export function ScheduleEmpty({ locale, onAddDate, title }: Pick<ScheduleProps,"locale" | "onAddDate"> & { title: string }) {
  const zh = locale.startsWith("zh");
  return (
    <EmptyState variant="full" icon={<CalendarDays size={24} />} title={title}
      description={zh ? "添加日期属性来安排页面。" : "Add a date property to schedule pages."}
      primaryAction={onAddDate && <button type="button" className="db-add-date focus-ring"
        onClick={onAddDate}><CalendarPlus size={15} />{zh ? "添加日期属性" : "Add a date property"}</button>} />
  );
}

export function ScheduleFields({ row, props, exclude }: { row: DBRow; props: ScheduleProps; exclude: string[] }) {
  const fields = props.properties.filter(field => !field.config?.primary && !exclude.includes(field.id) && !props.hidden?.[field.id]);
  if (!fields.length) return null;
  return (
    <dl className="db-schedule-fields">
      {fields.map(property => <CardField key={property.id} property={property}
        value={props.valueFor(row, property.id)} computed={props.computedFor?.(row, property)} />)}
    </dl>
  );
}
