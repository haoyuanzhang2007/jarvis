"use client";

import Link from "next/link";
import { Check, ChevronDown, Plus } from "lucide-react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { toast } from "sonner";
import { DiscussionCount } from "./row-discussions";
import { PageGlyph } from "@/components/page-glyph";
import { weekdayOrder, weekStartsOnForLocale } from "@/components/ui/calendar-grid";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useWeekStart } from "@/components/ui/week-start";
import { MS_PER_DAY, monthGrid, placeEvents, weekGrid, type CalendarGrid } from "@/lib/calendar-multiday";
import { adjustSpan, calendarSpan, dayKey, dayRange, localDay, putOnDays, type DateGesture, type DayRange } from "@/lib/calendar-schedule";
import { dateCellLabel, type StoredDate } from "@/lib/date-draft";
import { TAG_PALETTE, type TagHue } from "@/lib/design-tokens";
import { t } from "@/lib/i18n";
import { optionSurface, type DBRow } from "./database-types";
import { DateJump, DateNav, ScheduleEmpty, ScheduleFields, Unscheduled, useSchedule, type ScheduleProps } from "./schedule-controls";
import { usePointerMove } from "./use-pointer-move";

export type CalendarProps = ScheduleProps;

export function calendarEventHue(id: string): TagHue {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }
  return TAG_PALETTE[hash % TAG_PALETTE.length];
}

type Event = { id: string; row: DBRow; date: StoredDate; start: number; end: number };

function monthAt(day: number, delta: number) {
  const date = new Date(day * MS_PER_DAY);
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + delta, 1) / MS_PER_DAY);
}

/** Append entire weeks, so a day shared between two months is rendered once. */
export function calendarWindow(anchor: number, starts: number, week: boolean, offset: number): CalendarGrid {
  if (week) return weekGrid(anchor, starts);
  const date = new Date(anchor * MS_PER_DAY);
  const month = monthGrid(date.getUTCFullYear(), date.getUTCMonth(), {weekStartsOn: starts});
  const weeks = Array.from({length: month.weeks.length + 5}, (_, i) =>
    weekGrid(month.days[0].dayIndex + (i + offset) * 7, starts).days);
  return { ...month, weeks, days: weeks.flat() };
}

function atPoint(element: Element | null, x: number) {
  const owner = element?.closest<HTMLElement>("[data-first-day]");
  if (!owner) return null;
  const box = owner.getBoundingClientRect();
  const fraction = (getComputedStyle(owner).direction === "rtl" ? box.right - x : x - box.left) / box.width;
  return Number(owner.dataset.firstDay) + Math.max(0, Math.min(6, Math.floor(fraction * 7)));
}

export function CalendarSurface(props: CalendarProps) {
  const {locale, workspaceSlug, rows, schedule = {}, onScheduleChange, onReschedule, onAddDay} = props;
  const {start, pending, value, submit, notice} = useSchedule(props);
  const zh = locale.startsWith("zh");
  const today = localDay();
  const [anchor, setAnchor] = useState(today);
  const [visible, setVisible] = useState(today);
  const [offset, setOffset] = useState(0);
  const [direction, setDirection] = useState(0);
  const [mode, setMode] = useState<"week" | "month">();
  const scale = mode ?? schedule.calendar ?? "month";
  const week = scale === "week";
  const firstDay = useWeekStart(weekStartsOnForLocale(locale));
  const viewport = useRef<HTMLDivElement>(null);
  const pin = useRef<{day: string; y: number} | null>(null);
  const [expanded, expand] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState<{id: string; days?: DayRange} | null>(null);
  const move = usePointerMove();
  const grid = calendarWindow(anchor, firstDay, week, offset);
  const visibleMonth = new Date(visible * MS_PER_DAY).getUTCMonth();

  useLayoutEffect(() => {
    const scroller = viewport.current;
    const restore = pin.current;
    pin.current = null;
    if (!scroller) return;
    if (!restore) { scroller.scrollTop = 0; return; }
    const match = scroller.querySelector<HTMLElement>(`[data-first-day="${restore.day}"]`);
    if (match) scroller.scrollTop += match.getBoundingClientRect().top - restore.y;
  }, [anchor, firstDay, offset, week]);

  const jump = (to: number) => {
    setDirection(Math.sign(to - visible));
    setAnchor(to);
    setVisible(to);
    setOffset(0);
    pin.current = null;
    if (viewport.current) viewport.current.scrollTop = 0;
  };
  const scroll = () => {
    const el = viewport.current;
    if (!el || week || pin.current) return;
    const { top } = el.getBoundingClientRect();
    const weeks = Array.from(el.querySelectorAll<HTMLElement>("[data-first-day]"));
    const active = weeks.find(row => row.getBoundingClientRect().bottom >= top + 44);
    if (active) setVisible(Number(active.dataset.firstDay) + 3);
    const shift = el.scrollHeight - el.clientHeight - el.scrollTop < 110 ? 3 :
      (offset > 0 && el.scrollTop < 70 ? -3 : 0);
    if (!shift || !active || moving) return;
    pin.current = {day: active.dataset.firstDay!, y: active.getBoundingClientRect().top};
    setOffset(prev => Math.max(0, prev + shift));
  };

  const events: Event[] = [];
  const unscheduled: DBRow[] = [];
  if (start) for (const row of rows) {
    const date = value(row, start);
    if (date) events.push({ id: row.id, row, date, ...calendarSpan(date) });
    else unscheduled.push(row);
  }

  const update = (entry: Event, days: DayRange) => {
    if (!start || !onReschedule || entry.row.locked) return;
    const after = putOnDays(entry.date, days);
    if (after) submit(entry.row, [{ propertyId: start.id, before: entry.date, after }]);
    else toast.error(zh ? "该时间在所选日期无效" : "That time is unavailable on the selected day.");
  };
  const grab = (event: PointerEvent<HTMLElement>, entry: Event) => {
    const scope = viewport.current;
    if (!scope || !onReschedule || entry.row.locked) return;
    const origin = atPoint(event.currentTarget, event.clientX);
    if (origin == null) return;
    const edge = ((event.target as Element).closest<HTMLElement>("[data-edge]")?.dataset.edge ?? "move") as DateGesture;
    const range = dayRange(entry.date);
    move(event, {
      scope, item: event.currentTarget, hideGhost: edge !== "move",
      start: () => setMoving({id: entry.id, days: range}),
      update: (el, point, commit) => {
        const day = atPoint(el, point.x);
        const days = day === null ? undefined : adjustSpan(range, edge, day - origin);
        if (commit) { if (days) update(entry, days); }
        else setMoving({id: entry.id, days});
      },
      finish: () => setMoving(null),
    });
  };

  const header = (
    <div className="db-schedule-head">
      <DateJump locale={locale} anchor={visible} jump={jump} />
      <div className="db-schedule-tools">
        {start && <Unscheduled toolbar={props.toolbar} locale={locale} rows={unscheduled} attribute={start} workspaceSlug={workspaceSlug}
          schedule={onReschedule ? submit : undefined} />}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" className="db-time-scale focus-ring" aria-label={zh ? "日历显示方式" : "Calendar scale"}>
              {week ? (zh ? "周" : "Week") : (zh ? "月" : "Month")} <ChevronDown size={14}/>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-36">
            {(["month","week"] as const).map(next => (
              <DropdownMenuItem key={next} onSelect={() => {
                jump(week || visible !== today && monthAt(visible,0) !== monthAt(today,0) ? visible : today);
                if (onScheduleChange) onScheduleChange({calendar: next});
                else setMode(next);
              }}>
                {next === "week" ? (zh ? "周" : "Week") : (zh ? "月" : "Month")}
                {next === scale && <Check className="ms-auto" size={15}/>}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DateNav locale={locale} unit={week ? (zh ? "周" : "week") : (zh ? "月" : "month")}
          move={delta => jump(week ? visible + delta * 7 : monthAt(visible, delta))} today={() => jump(today)} />
      </div>
    </div>
  );

  if (!start) return <div className="db-schedule">{header}
    <ScheduleEmpty locale={locale} title={t(locale, "calendarNeedsDate")} onAddDate={props.onAddDate} /></div>;
  const layout = placeEvents(grid, events);
  const monthName = new Intl.DateTimeFormat(locale, {month: "short", timeZone: "UTC"});
  const cap = week ? Infinity : 4;
  return (
    <section className="db-schedule" data-scale={scale} data-wrap={schedule.wrap || undefined} aria-busy={pending}>
      {header}
      <div className="db-calendar-labels">{weekdayOrder(firstDay).map(label => <span key={label}>{t(locale, label)}</span>)}</div>
      <div className="db-calendar-grid" data-testid="calendar-grid" ref={viewport} onScroll={scroll} data-dragging={moving?.id}>
        <div key={anchor + ":" + scale} className="db-calendar-sheet" data-direction={direction}>
          {layout.weeks.map(({days, placements, laneCount}) => {
            const key = days[0].key;
            const open = expanded.has(key);
            const lanes = open ? laneCount : Math.min(laneCount, cap);
            const extra = placements.filter(place => place.lane >= cap).length;
            return (
              <div className="db-calendar-week" key={key} data-first-day={days[0].dayIndex}
                style={{ gridTemplateRows: `32px ${lanes ? "repeat(" + lanes + ", auto)" : ""} minmax(6px, 1fr) ${extra ? "25px" : ""}` }}>
                {days.map((day, index) => {
                  const marked = !!moving?.days && day.dayIndex >= moving.days.start && day.dayIndex <= moving.days.end;
                  const date = new Date(day.dayIndex * MS_PER_DAY);
                  return (
                    <div className="db-calendar-day" key={day.key} data-calendar-day={day.key}
                      data-outside={!week && day.month !== visibleMonth || undefined} data-marked={marked || undefined}
                      style={{gridColumn: index + 1}}>
                      {onAddDay && <button type="button" className="focus-ring"
                        aria-label={(zh ? "新建页面 " : "New page on ") + day.key} onClick={() => onAddDay(start.id, day.key)}>
                        <Plus size={16} /></button>}
                      <time dateTime={day.key} aria-current={day.dayIndex === today ? "date" : undefined}>
                        {day.date === 1 && <b>{monthName.format(date)}</b>}<span>{day.date}</span>
                      </time>
                    </div>
                  );
                })}
                {placements.map(({event, startCol, span, lane, continuesAfter, continuesBefore}) => {
                  if (lane >= lanes) return null;
                  const {row, date} = event;
                  const title = row.title || t(locale, "untitled");
                  const color = props.colorOf?.(row);
                  const drag = !!onReschedule && !row.locked;
                  const timed = !date.allDay && date.start.includes("T") && !continuesBefore;
                  return (
                    <div key={event.id} className="db-calendar-item" data-row-card={row.id}
                      data-commented={!!row.discussionCount&&!continuesBefore||undefined}
                      style={{ gridColumn: `${startCol + 1} / span ${span}`, gridRow: lane + 2 }}>
                    <Tooltip label={title + " · " + dateCellLabel(date, locale)}>
                      <Link prefetch={false} href={`/w/${workspaceSlug}/${row.id}`} aria-label={title} draggable={false} className="db-calendar-card focus-ring"
                        data-continued={continuesBefore || undefined} data-continues={continuesAfter || undefined}
                        data-moving={moving?.id === event.id || undefined} data-movable={drag || undefined}
                        style={{
                          "--event-hue": `var(--tag-${calendarEventHue(row.id)}-fg)`,
                          ...(color ? {backgroundColor: optionSurface(color)} : {}) } as CSSProperties}
                        onPointerDown={e => grab(e, event)}
                        onKeyDown={e => {
                          if (!drag || !e.altKey || e.metaKey || e.ctrlKey) return;
                          const sign = getComputedStyle(e.currentTarget).direction === "rtl" ? -1 : 1;
                          const step = {ArrowRight: sign, ArrowLeft: -sign, ArrowDown: 7, ArrowUp: -7}[e.key];
                          if (!step) return;
                          e.preventDefault();
                          e.stopPropagation();
                          update(event, adjustSpan(dayRange(date), e.shiftKey ? "end" : "move", step));
                        }}>
                        {drag && !continuesBefore && <span data-edge="start" />}
                        <div className="db-schedule-title">
                          {!schedule.hideIcon && <span aria-hidden><PageGlyph icon={row.icon} /></span>}
                          <strong>{title}</strong>
                        </div>
                        {timed && <time dateTime={date.start}>{date.start.slice(11,16)}
                          {date.end?.includes("T") && date.end !== date.start && " → " + date.end.slice(11,16)}</time>}
                        <ScheduleFields props={props} row={row} exclude={[start.id]} />
                        {drag && !continuesAfter && <span data-edge="end" />}
                      </Link>
                    </Tooltip>
                    {!continuesBefore && <DiscussionCount row={row} locale={locale}/>}
                    </div>
                  );
                })}
                {extra > 0 && <button type="button" className="db-calendar-more focus-ring" aria-expanded={open}
                  onClick={() => expand(prev => {
                    const next = new Set(prev);
                    if (open) next.delete(key); else next.add(key);
                    return next;
                  })}>{open ? (zh ? "收起" : "Show less") : (zh ? `另有 ${extra} 项` : `+${extra} more`)}</button>}
              </div>
            );
          })}
        </div>
      </div>
      <div role="status" className="sr-only">{moving?.days ? dayKey(moving.days.start) + " – " + dayKey(moving.days.end) : notice}</div>
    </section>
  );
}
