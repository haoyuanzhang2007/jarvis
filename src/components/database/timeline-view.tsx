"use client";

import Link from "next/link";
import { Check, ChevronDown, ChevronsLeft, ChevronsRight, MoveLeft, MoveRight, Plus } from "lucide-react";
import {
  useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent,
} from "react";
import { toast } from "sonner";
import { PageGlyph } from "@/components/page-glyph";
import { weekStartsOnForLocale } from "@/components/ui/calendar-grid";
import { useWeekStart } from "@/components/ui/week-start";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { timeLanes, TimeGroupLabel, type TimeGrouping } from "./timeline-groups";
import { Tooltip } from "@/components/ui/tooltip";
import { t } from "@/lib/i18n";
import { dayKey, localDay, type DateGesture, type ScheduleConfig, type TimelineScale } from "@/lib/calendar-schedule";
import { dateCellLabel } from "@/lib/date-draft";
import { computeEdgeRoutes, type BarRect, type TimelineEdge } from "@/lib/dependency-arrows";
import { useFlipList } from "@/lib/layout-shift";
import { moveToSlot } from "@/lib/view-order";
import {
  DAY, adjustTimeline, timeAxis, timeLabels, timelineEdits, timelineSpan, timelineStep, shiftFocus,
  type MinuteSpan, type TimeAxis, type TimelineDates,
} from "@/lib/timeline-scale";
import { optionSurface, type DBRow } from "./database-types";
import { DateJump, DateNav, ScheduleFields, Unscheduled, useSchedule, type ScheduleProps } from "./schedule-controls";
import { timelineScaleOptions } from "./schedule-settings";
import { TimelineTable, type TimeTableProps } from "./timeline-table";
import { usePointerMove } from "./use-pointer-move";

export type TimelineProps = Omit<ScheduleProps, "valueFor"> & Partial<Pick<ScheduleProps, "valueFor">> &
  TimeGrouping & TimeTableProps & { edges?: TimelineEdge[]; editable?: boolean };
const PITCH = 42;
const BAR = 30;
type Job = { row: DBRow; dates: TimelineDates; span: MinuteSpan };
type Travel = { id: string; range?: MinuteSpan; slot?: string };
type Position = { day: number; min: number; max: number };
const dateFor = (row: DBRow, propertyId: string) => row.propertyValues.find(cell => cell.propertyId === propertyId)?.value;
const asDay = (minute: number) => Math.floor(minute / DAY);
const centre = (day: number) => day * DAY + DAY / 2;

function Links({ bars, edges, height, width }: { bars: BarRect[]; edges?: TimelineEdge[]; height: number; width: number }) {
  if (!edges?.length) return null;
  const routes = computeEdgeRoutes(bars, edges);
  const arrow = { right: "M-5,-4 L0,0 L-5,4", left: "M5,-4 L0,0 L5,4", up: "M-4,5 L0,0 L4,5", down: "M-4,-5 L0,0 L4,-5" };
  return (
    <svg className="db-time-links" width={width} height={height} aria-hidden data-testid="timeline-arrows">
      {routes.map(({edgeId, path}) => <g key={edgeId} data-testid={`timeline-edge-${edgeId}`}>
        <polyline points={[path.start, ...path.points, path.end].map(point => point.x + "," + point.y).join(" ")} />
        <path d={arrow[path.direction]} transform={`translate(${path.end.x},${path.end.y})`} />
      </g>)}
    </svg>
  );
}

function bounds(axis: TimeAxis, span: MinuteSpan, i: number, id: string): BarRect {
  const x = axis.x(span.start);
  return { id, x, width: Math.max(22, axis.x(span.end) - x), height: BAR, y: i * PITCH + (PITCH - BAR) / 2 };
}

export function TimelineSurface({ valueFor = dateFor, editable = true, edges, ...input }: TimelineProps) {
  const props = { ...input, valueFor };
  const {locale, workspaceSlug, rows, onAddDate, onScheduleChange, onReschedule, onReorderRows, onAddDay} = props;
  const { start, end, submit, value, notice, pending } = useSchedule(props);
  const zh = locale.startsWith("zh");
  const today = localDay();
  const [local, setLocal] = useState<ScheduleConfig>({});
  const preferences = { ...props.schedule, ...local };
  const setPreference = (patch: ScheduleConfig) => {
    if (onScheduleChange) onScheduleChange(patch);
    else setLocal(previous => ({ ...previous, ...patch }));
  };
  const {showTable = false, scale = "month"} = preferences;
  const [zoom, zoomTo] = useState("1");
  const [focus, setFocus] = useState(() => ({ day: today, minute: centre(today) }));
  const [position, setPosition] = useState<Position>({day: today, min: -Infinity, max: Infinity});
  const [travel, setTravel] = useState<Travel | null>(null);
  const [cursor, setCursor] = useState<{rowId?: string; at: number} | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const tracks = useRef<HTMLDivElement>(null);
  const begin = usePointerMove();
  const axis = useMemo(() => timeAxis(scale, Number(zoom), focus.day), [scale, zoom, focus.day]);
  const first = useWeekStart(weekStartsOnForLocale(locale));
  const labels = useMemo(() => timeLabels(axis, first, locale, today), [axis, first, locale, today]);
  const [folded, fold] = useState<string[]>([]);
  const planned: DBRow[] = [];
  const missing: DBRow[] = [];
  for (const row of rows) {
    if (start && value(row, start)) planned.push(row);
    else missing.push(row);
  }
  const lanes = timeLanes(showTable ? rows : planned, props.properties, locale, props, folded,
    key => fold(keys => keys.includes(key) ? keys.filter(k => k !== key) : [...keys,key]));
  const ids = lanes.map(lane => "row" in lane ? lane.row.id : "");
  const arranged = lanes.flatMap(lane => "row" in lane ? [lane.row] : []);
  useFlipList(tracks, [ids.join(",")]);
  const height = (lanes.length + 1) * PITCH;
  const syncVertical = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (from && to && Math.abs(from.scrollTop - to.scrollTop) >= 1) to.scrollTop = from.scrollTop;
  };
  const measure = () => {
    const el = scroller.current;
    if (!el) return;
    syncVertical(el, panel.current);
    const min = axis.minute(el.scrollLeft);
    const max = axis.minute(el.scrollLeft + el.clientWidth);
    const middle = (min + max) / 2;
    setPosition({day: asDay(middle), min, max});
    if (travel || el.scrollWidth < el.clientWidth * 1.5) return;
    if (el.scrollLeft < 180 || el.scrollWidth - el.clientWidth - el.scrollLeft < 180) {
      setFocus({ day: asDay(middle), minute: middle });
    }
  };
  const go = (day: number, at = centre(day)) => setFocus({ day, minute: at });
  const goToday = () => {
    const now = new Date();
    go(today, axis.tick > 0 && axis.tick < DAY ? today * DAY + now.getHours() * 60 + now.getMinutes() : centre(today));
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollLeft = axis.x(focus.minute) - el.clientWidth / 2;
    syncVertical(el, panel.current);
    const min = axis.minute(el.scrollLeft);
    const max = axis.minute(el.scrollLeft + el.clientWidth);
    setPosition({day: asDay((min+max)/2), min, max});
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const min = axis.minute(el.scrollLeft);
      const max = axis.minute(el.scrollLeft + el.clientWidth);
      setPosition({day: asDay((min+max)/2), min, max});
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [axis, focus, showTable, start?.id]);

  if (!start) return <EmptyState variant="compact" icon={<MoveRight size={17} />}
    title={t(locale, "timelineNeedsDate")} description={zh ? "添加日期属性来安排页面。" : "Add a date property to schedule pages."}
    primaryAction={onAddDate && <button type="button" className="db-add-date focus-ring"
      onClick={onAddDate}><Plus size={15} />{zh ? "添加日期属性" : "Add a date property"}</button>} />;

  const jobs = new Map<string, Job>();
  const rects: BarRect[] = [];
  for (const [i,lane] of lanes.entries()) {
    if ("group" in lane) continue;
    const {row} = lane;
    const from = value(row, start);
    if (!from) continue;
    const dates: TimelineDates = { from, until: end ? value(row, end) : undefined };
    const span = timelineSpan(dates);
    jobs.set(row.id, {row, dates, span});
    rects.push(bounds(axis, travel?.id === row.id && travel.range || span, i, row.id));
  }

  const save = (job: Job, span: MinuteSpan) => {
    if (span.start === job.span.start && span.end === job.span.end) return;
    const edits = timelineEdits(job.dates, span, start.id, end?.id);
    if (!edits) toast.error(zh ? "所选时间无效" : "That time is unavailable on the selected day.");
    else submit(job.row, edits);
  };
  const keyMove = (e: KeyboardEvent<HTMLElement>, job: Job, edge: DateGesture) => {
    if (e.metaKey || e.ctrlKey || !editable) return;
    if (!["ArrowRight","ArrowLeft","ArrowUp","ArrowDown","Home","End"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.altKey && edge === "move" && (e.key === "ArrowUp" || e.key === "ArrowDown") && onReorderRows) {
      const to = ids[ids.indexOf(job.row.id) + (e.key === "ArrowUp" ? -1 : 1)];
      if (to) onReorderRows(moveToSlot(ids.filter(Boolean), job.row.id, to));
      return;
    }
    const unit = timelineStep(job.dates, axis);
    const step = unit * (e.shiftKey ? 7 : 1);
    const min = Math.ceil(position.min / DAY) * DAY;
    const max = Math.floor(position.max / DAY) * DAY;
    const delta = e.key === "Home" ? min - (edge === "end" ? job.span.end : job.span.start)
      : e.key === "End" ? max - (edge === "start" ? job.span.start : job.span.end)
      : ["ArrowRight","ArrowDown"].includes(e.key) ? step : -step;
    const range = adjustTimeline(job.span, edge, delta, unit);
    save(job, range);
  };
  const grab = (e: PointerEvent<HTMLElement>, job: Job, edge: DateGesture) => {
    const scope = scroller.current;
    const surface = content.current;
    const item = e.currentTarget.closest<HTMLElement>(".db-time-bar");
    if (!scope || !surface || !item || !editable || job.row.locked || !onReschedule) return;
    const origin = e.clientX - surface.getBoundingClientRect().left;
    const y = e.clientY;
    const id = job.row.id;
    const step = timelineStep(job.dates, axis);
    begin(e, {
      scope, item, hideGhost: true,
      start: () => { setCursor(null); setTravel({id, range: job.span}); },
      update: (over, point, commit) => {
        if (!over) { if (!commit) setTravel({id}); return; }
        const dx = point.x - surface.getBoundingClientRect().left - origin;
        if (edge === "move" && onReorderRows && Math.abs(point.y - y) > Math.max(PITCH / 2, Math.abs(dx))) {
          const rowAt = Math.floor((point.y - tracks.current!.getBoundingClientRect().top) / PITCH);
          const slot = ids[rowAt];
          if (commit) {
            if (slot && slot !== id) onReorderRows(moveToSlot(ids.filter(Boolean), id, slot));
          } else setTravel({id, slot});
          return;
        }
        const range = adjustTimeline(job.span, edge, dx / axis.px * DAY, step);
        if (commit) save(job, range);
        else setTravel({id, range});
      },
      finish: () => setTravel(null),
    });
  };

  const scales = timelineScaleOptions(zh);
  const setScale = (id: TimelineScale) => {
    const minute = (position.min + position.max) / 2;
    go(position.day, Number.isFinite(minute) ? minute : centre(position.day));
    setPreference({scale: id});
  };
  const actionName = showTable ? (zh ? "隐藏表格" : "Hide table") : (zh ? "显示表格" : "Show table");
  const noDate = zh ? "无日期" : "No date";
  const atDay = (x: number) => asDay(axis.minute(x - (content.current?.getBoundingClientRect().left ?? 0)));
  const mark = (row: DBRow, at: number) => submit(row, [{propertyId: start.id, before: null, after: {start: dayKey(at), allDay: true}}]);
  const now = new Date();
  const indicator = axis.x(today * DAY + now.getHours()*60 + now.getMinutes());
  const putTitle = (row: DBRow) => row.title || t(locale, "untitled");

  return (
    <section className="db-schedule db-time" data-table={showTable || undefined} aria-busy={pending}
      style={{"--pitch": PITCH + "px", "--bar": BAR + "px"} as CSSProperties}>
      <header className="db-schedule-head">
        <div className="db-time-start">
          <Tooltip label={actionName}>
            <button type="button" className="focus-ring db-time-panel" aria-label={actionName} aria-pressed={showTable}
              onClick={() => { go(position.day); setPreference({showTable: !showTable}); }}>
              {showTable ? <ChevronsLeft size={17} /> : <ChevronsRight size={17} />}
            </button>
          </Tooltip>
          <DateJump locale={locale} anchor={position.day} jump={go} />
        </div>
        <div className="db-schedule-tools">
          <Unscheduled toolbar={props.toolbar} rows={missing} locale={locale} workspaceSlug={workspaceSlug} attribute={start} schedule={onReschedule ? submit : undefined} />
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" className="db-time-scale focus-ring" aria-label={zh ? "时间刻度" : "Time scale"}>
                {scales.find(item => item.id === scale)?.name}<ChevronDown size={14} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-36">
              {scales.map(item => <DropdownMenuItem key={item.id} onSelect={() => setScale(item.id)}>
                {item.name}{scale === item.id && <Check className="ms-auto" size={15} />}
              </DropdownMenuItem>)}
              <div className="db-time-zoom" role="group" aria-label={zh ? "时间轴缩放" : "Timeline zoom"}>
                {["1","2","4"].map(level => (
                  <DropdownMenuItem key={level} aria-pressed={zoom === level}
                    onSelect={() => { go(position.day); zoomTo(level); }}>{level}×</DropdownMenuItem>
                ))}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
          <DateNav locale={locale} unit={zh ? "段时间" : "period"}
            move={by => go(shiftFocus(position.day, scale, by))} today={goToday} />
        </div>
      </header>

      <div className="db-time-frame">
        {showTable && <TimelineTable props={{...props, rows:arranged}} lanes={lanes} panel={panel} sync={() => syncVertical(panel.current, scroller.current)} />}
        <div className="db-time-scroller" dir="ltr" ref={scroller} onScroll={measure}>
          <div ref={content} style={{ width: axis.width }} className="db-time-canvas" data-travel={travel?.id}>
            <div className="db-time-axis border-border-strong" data-testid="timeline-axis" aria-hidden>
              {labels.map(label => (
                <span key={label.at} style={{left: label.left, width: label.width}} data-now={label.today || undefined}>
                  <b>{label.text}</b>
                </span>
              ))}
            </div>
            <div className="db-time-lines" aria-hidden>
              {labels.map(label => <span key={label.at} style={{left: label.left, width: label.width}}
                data-weekend={label.weekend || undefined} />)}
              {indicator >= 0 && indicator < axis.width && (
                <i data-testid="timeline-today" className="bg-danger" style={{left: indicator}} />
              )}
            </div>
            <div className="db-time-tracks" ref={tracks} onPointerLeave={() => setCursor(null)}>
              <Links bars={rects} edges={edges} height={height} width={axis.width} />
              {lanes.map((lane, i) => {
                if ("group" in lane) return (
                  <div className="db-time-track db-time-group-lane" key={"group:" + lane.group.key}>
                    {!showTable && <TimeGroupLabel group={lane.group} zh={zh}/>}
                  </div>
                );
                const {row} = lane;
                const job = jobs.get(row.id);
                const title = putTitle(row);
                const range = travel?.id === row.id ? travel.range : undefined;
                const span = range ?? job?.span;
                const canMove = editable && !row.locked;
                const left = span && span.start < position.min;
                const right = span && span.end > position.max;
                const link = `/w/${workspaceSlug}/${row.id}`;
                const attribute = job?.dates;
                const color = props.colorOf?.(row);
                const x = span && bounds(axis, span, i, row.id);
                const visible = x && x.x < axis.width && x.x + x.width > 0;
                const date = attribute && dateCellLabel(attribute.from,locale) +
                  (attribute.until ? " → " + dateCellLabel(attribute.until,locale) : "");
                const gesture = (edge: DateGesture) => {
                  const minute = edge === "end" ? span!.end : span!.start;
                  const label = t(locale,edge === "move" ? "timelineMoveItem" : edge === "start" ? "timelineResizeStart" : "timelineResizeEnd");
                  return {
                    role: canMove ? "slider" : undefined, tabIndex: canMove ? 0 : -1,
                    "aria-label": canMove ? label + ": " + title : title, "aria-valuenow": canMove ? minute : undefined,
                    "aria-valuemin": canMove ? Math.min(axis.from, minute) : undefined,
                    "aria-valuemax": canMove ? Math.max(axis.to, minute) : undefined,
                    "aria-valuetext": canMove ? date : undefined,
                    "data-testid": `timeline-${edge === "move" ? "bar" : "resize-" + edge}-${row.id}`,
                    onPointerDown: canMove ? (e: PointerEvent<HTMLElement>) => grab(e,job!,edge) : undefined,
                    onKeyDown: canMove ? (e: KeyboardEvent<HTMLElement>) => keyMove(e,job!,edge) : undefined,
                  };
                };
                const jumpTo = (at: number) => go(asDay(at), at);
                const short = x && x.width < 116;
                const clipped = x && left ? Math.min(x.width - 32, Math.max(0, axis.x(position.min) - Math.max(x.x, 0) + 25)) : 0;
                return (
                  <div className="db-time-track" key={row.id} data-flip-id={row.id}
                    data-over={travel?.slot === row.id || undefined} data-moving={travel?.id === row.id || undefined}
                    onPointerMove={e => {
                      if (travel || job || !canMove || !onReschedule || (e.target as Element).closest(".db-time-missing")) {
                        if (cursor) setCursor(null);
                        return;
                      }
                      const at = atDay(e.clientX);
                      if (cursor?.rowId !== row.id || cursor.at !== at) setCursor({rowId: row.id, at});
                    }}>
                    {span && job && x ? <>
                      {left && !travel && <button type="button" className="db-time-jump focus-ring" data-side="left"
                        aria-label={(zh ? "跳转至开始 " : "Jump to start of ") + title}
                        style={{left: (Number.isFinite(position.min) ? axis.x(position.min) : 0)+5}} onClick={() => jumpTo(span.start)}><MoveLeft size={15} /></button>}
                      {right && !travel && <button type="button" className="db-time-jump focus-ring" data-side="right"
                        aria-label={(zh ? "跳转至结束 " : "Jump to end of ") + title}
                        style={{left: axis.x(position.max)-29}} onClick={() => jumpTo(span.end - 1)}><MoveRight size={15} /></button>}
                      {visible && <div className="db-time-bar" data-short={short || undefined} data-movable={canMove || undefined}
                        style={{ left: Math.max(0, x.x), width: Math.min(x.x + x.width, axis.width) - Math.max(0, x.x),
                          ...(color ? { backgroundColor: optionSurface(color) } : {}) }}>
                        <Tooltip label={title + " · " + date}>
                          <Link prefetch={false} className="db-time-link focus-ring" style={clipped > 0 ? {paddingLeft: clipped + 8} : undefined} {...gesture("move")} href={link} draggable={false}>
                            <div className="db-schedule-title" dir="auto">
                              {!preferences.hideIcon && <span aria-hidden><PageGlyph icon={row.icon} /></span>}<strong>{title}</strong>
                            </div>
                            {!showTable && <ScheduleFields row={row} props={props} exclude={[start.id, end?.id ?? ""]} />}
                          </Link>
                        </Tooltip>
                        {canMove && <><span className="focus-ring" data-edge="start" {...gesture("start")} />
                          <span className="focus-ring" data-edge="end" {...gesture("end")} /></>}
                        {range && <output>{dayKey(asDay(range.start))} → {dayKey(asDay(range.end-1))}</output>}
                      </div>}
                    </> : <>
                      {!showTable && <Link prefetch={false} href={link} className="db-time-missing focus-ring" style={{left: (Number.isFinite(position.min) ? axis.x(position.min) : 0)+10}} draggable={false}>
                        <span>{title}</span><span>{noDate}</span>
                      </Link>}
                      {onReschedule && canMove && cursor?.rowId === row.id && (
                        <button type="button" className="db-time-add focus-ring"
                          aria-label={(zh ? "安排 " : "Schedule ") + title + " · " + dayKey(cursor.at)}
                          onClick={() => mark(row,cursor.at)} style={{left: axis.x(centre(cursor.at))}}>
                          <Plus size={14} />{dayKey(cursor.at)}
                        </button>
                      )}
                    </>}
                  </div>
                );
              })}
              <div className="db-time-track db-time-new"
                onPointerMove={e => {
                  if (travel || !onAddDay || (e.target as Element).closest(".db-time-missing")) {
                    if (cursor) setCursor(null);
                    return;
                  }
                  const at = atDay(e.clientX);
                  if (cursor?.at !== at || cursor.rowId) setCursor({at});
                }}>
                {!showTable && onAddDay && <button type="button" className="db-time-missing focus-ring"
                  onClick={() => onAddDay(start.id, dayKey(position.day))}
                  style={{left:(Number.isFinite(position.min) ? axis.x(position.min) : 0)+8}}><Plus size={15} />{zh ? "新建页面" : "New page"}</button>}
                {onAddDay && cursor && !cursor.rowId && <button type="button" className="db-time-add focus-ring"
                  onClick={() => onAddDay(start.id,dayKey(cursor.at))} style={{left:axis.x(centre(cursor.at))}}>
                  <Plus size={14} />{dayKey(cursor.at)}
                </button>}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="sr-only" role="status">{notice}</div>
    </section>
  );
}
