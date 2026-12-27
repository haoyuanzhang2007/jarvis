"use client";

import type { CSSProperties } from "react";
import { CalendarSurface, type CalendarProps } from "./calendar-view";
import { TimelineSurface, type TimelineProps } from "./timeline-view";
import { ChartSurface, type ChartProps } from "./chart-view";
import { MS_PER_DAY, type CalendarDay } from "@/lib/calendar-multiday";
import { cn } from "@/lib/utils";
import type { TagHue } from "@/lib/design-tokens";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Timeline, chart and calendar views for a database.
 *
 * Extracted from `database-view.tsx` (P3) so the file that owns
 * the table/board/list renderers keeps shrinking toward a testable size. The
 * chart body is built by the pure `@/lib/chart-data` engine and the timeline can
 * stroke dependency arrows routed by `@/lib/dependency-arrows`.
 *
 * Design-system adoption (docs/DESIGN_SYSTEM.md):
 * - colour/duration/z-index/radius come from tokens (`var(--tag-*)`,
 *   `--dur-*`, `--ease-smooth`) — never a raw hex, a magic z or an ad-hoc ms;
 * - every list/panel has its loading (skeleton), empty (`EmptyState`) and
 *   content states, and the empty states stay actionable;
 * - chart items animate in on mount with `transform`/`opacity` only (no layout
 *   shift) and skip the animation entirely under `prefers-reduced-motion`;
 * - hover values are real `Tooltip`s, not `title` attributes.
 *
 * The pure geometry/animation maps (`timelineLaneY`, `chartItemMotion`,
 * `pieSliceArcs`, `calendarBarTop`, …) are exported so the node tests can pin
 * them without a DOM.
 */

/* --------------------------------------------------------------------------- */
/* Shared geometry                                                             */
/* --------------------------------------------------------------------------- */

/** Vertical pitch of one timeline row, in px — shared by the bars and arrows. */
const ROW_PITCH = 44;
/** Height of one timeline bar, in px. */
const BAR_HEIGHT = 18;
/** Horizontal coordinate space the bars (and arrows) are laid out in. */
const TIMELINE_WIDTH = 1000;
/** Zoom multipliers the timeline `Segmented` offers. */
export const TIMELINE_ZOOM_LEVELS = [1, 2, 4] as const;

/* --------------------------------------------------------------------------- */
/* Timeline: pure geometry                                                     */
/* --------------------------------------------------------------------------- */

/** The x offset (in the shared coordinate space) for a bar's left edge. */
export function timelineBarOffset(offsetPct: number): number {
  return (offsetPct / 100) * TIMELINE_WIDTH;
}

/** The clamped width (in the shared coordinate space) for a bar. */
export function timelineBarWidth(widthPct: number): number {
  return Math.max(1, (widthPct / 100) * TIMELINE_WIDTH);
}

/** The top (px) of a bar packed into `lane`. */
export function timelineLaneY(lane: number): number {
  return lane * ROW_PITCH + (ROW_PITCH - BAR_HEIGHT) / 2;
}

/** Total height (px) of a timeline with `laneCount` lanes. */
export function timelineHeight(laneCount: number): number {
  return Math.max(1, Math.max(1, laneCount) * ROW_PITCH);
}

/** Horizontal-guide offsets (px) between `laneCount` lanes. */
export function timelineLaneGuides(laneCount: number): number[] {
  const lanes = Math.max(0, Math.trunc(laneCount));
  return Array.from({ length: lanes }, (_, lane) => lane * ROW_PITCH).filter(
    (offset) => offset > 0,
  );
}

/** Percent position of a tick on `[from, to]`. */
export function timelineTickPct(tickMs: number, fromMs: number, toMs: number): number {
  const span = Math.max(1, toMs - fromMs);
  return ((tickMs - fromMs) / span) * 100;
}

/** Rendered width of the timeline body at a zoom multiplier. */
export function timelineZoomWidthPct(zoom: number): number {
  return Math.max(1, zoom) * 100;
}

/** The hover text of a timeline bar: the exact inclusive date span. */
export function timelineTooltipLabel(startISO: string, endISO: string): string {
  return `${startISO.slice(0, 10)} → ${endISO.slice(0, 10)}`;
}

/* --------------------------------------------------------------------------- */
/* Chart: pure mapping                                                         */
/* --------------------------------------------------------------------------- */

/** The value a bar's width is measured against (never zero). */
export function chartBarMax(values: readonly (number | null)[]): number {
  return Math.max(1, ...values.map((value) => value ?? 0));
}

/** A bar's width as a percentage of the largest value. */
export function chartBarWidthPct(
  value: number | null | undefined,
  max: number,
): number {
  return Math.max(0, ((value ?? 0) / Math.max(1, max)) * 100);
}

/** One point on the 0..100 line box (`y` grows downwards). */
export function linePointCoords(
  values: readonly (number | null)[],
): { x: number; y: number }[] {
  const max = chartBarMax(values);
  const step = values.length > 1 ? 100 / (values.length - 1) : 0;
  return values.map((value, index) => ({
    x: index * step,
    y: 100 - ((value ?? 0) / max) * 100,
  }));
}

/** Circumference of the pie/donut arc radius. */
export function pieCircumference(radius: number): number {
  return 2 * Math.PI * radius;
}

/**
 * The `stroke-dasharray`/`stroke-dashoffset` geometry for every pie/donut slice,
 * plus the total the shares are computed against. Pure, so the node tests can
 * pin the angles.
 */
export function pieSliceArcs(
  slices: readonly { label: string; value: number }[],
  radius: number,
): {
  total: number;
  circumference: number;
  arcs: { label: string; value: number; fraction: number; dash: number; offset: number }[];
} {
  const circumference = pieCircumference(radius);
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  let consumed = 0;
  const arcs = slices.map((slice) => {
    const fraction = total > 0 ? slice.value / total : 0;
    const dash = fraction * circumference;
    const arc = {
      label: slice.label,
      value: slice.value,
      fraction,
      dash,
      offset: -consumed,
    };
    consumed += dash;
    return arc;
  });
  return { total, circumference, arcs };
}

/** `value` rendered for a cell/tooltip; an absent value reads `—`. */
export function formatChartValue(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : String(value);
}

/** The exact `label: value` tooltip text for a bar/line point. */
export function chartTooltipLabel(
  label: string,
  value: number | null | undefined,
): string {
  return `${label}: ${formatChartValue(value)}`;
}

/** The exact `label: value (share%)` tooltip text for a pie/donut slice. */
export function chartSliceTooltipLabel(
  label: string,
  value: number,
  total: number,
): string {
  const percent = total > 0 ? Math.round((value / total) * 100) : 0;
  return `${label}: ${value} (${percent}%)`;
}

/** The tag ink a chart mark is painted with — a token, never a raw hex. */
export function chartInk(hue: TagHue): string {
  return `var(--tag-${hue}-fg)`;
}

/* --------------------------------------------------------------------------- */
/* Chart: mount motion                                                         */
/* --------------------------------------------------------------------------- */

/** Per-item stagger step. Keeps every mark within 40 ms of its neighbour. */
export const CHART_STAGGER_MS = 40;
/** Cap the stagger so a long series never queues a slow reveal. */
export const CHART_STAGGER_MAX_STEPS = 8;

/**
 * The mount delay for the item at `index`: `index * step`, capped. Total stagger
 * never exceeds {@link CHART_STAGGER_MAX_STEPS} * {@link CHART_STAGGER_MS}.
 */
export function chartStaggerDelay(index: number): number {
  if (!Number.isFinite(index)) return 0;
  const step = Math.max(0, Math.trunc(index));
  return Math.min(step, CHART_STAGGER_MAX_STEPS) * CHART_STAGGER_MS;
}

/**
 * The mount-motion bundle for one chart item.
 *
 * - `reduced` → nothing at all: the mark renders visible immediately and never
 *   plays the animation (skipped, not shortened).
 * - before mount → hidden (`opacity-0` + a 4px rise), no transition, so the
 *   first paint occupies its final box and nothing shifts.
 * - after mount → the visible state plus a `--dur-2`/`--ease-smooth`
 *   `transform`+`opacity` transition, delayed by {@link chartStaggerDelay}.
 *
 * `motion-reduce:` mirrors the reduced flag for the single frame before the
 * media query is read, so a reduced-motion user never sees the hidden state.
 */
export function chartItemMotion(
  index: number,
  mounted: boolean,
  reduced: boolean,
): { className: string; style: CSSProperties | undefined } {
  if (reduced) return { className: "", style: undefined };
  const delay = chartStaggerDelay(index);
  const style: CSSProperties | undefined = mounted
    ? {
        transitionProperty: "opacity, transform",
        transitionDuration: "var(--dur-2)",
        transitionTimingFunction: "var(--ease-smooth)",
        transitionDelay: `${delay}ms`,
      }
    : undefined;
  return {
    className: cn(
      "motion-reduce:opacity-100 motion-reduce:translate-y-0",
      mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-1",
    ),
    style,
  };
}

/* --------------------------------------------------------------------------- */
/* Calendar: pure geometry                                                     */
/* --------------------------------------------------------------------------- */

/** Height of one multi-day bar lane on the calendar grid, in px. */
export const CALENDAR_LANE_HEIGHT = 20;
/** Space above the first lane in a week row (room for the day number), in px. */
export const CALENDAR_ROW_PAD = 24;
/** Lanes a week row may show before extra bars collapse into a "+N" badge. */
export const CALENDAR_MAX_LANES = 4;

/** Deterministic UTC "March 2026" month label (server and client agree). */
export function calendarMonthLabel(year: number, month: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month, 1)));
}

/** Short, locale-aware month label for the scale switch ("Mar"). */
export function monthShortLabel(year: number, month: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month, 1)));
}

/** Locale-aware compact label for a visible week ("9 Mar – 15 Mar"). */
export function weekRangeLabel(days: readonly CalendarDay[], locale: string): string {
  if (days.length === 0) return "";
  const format = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const first = format.format(new Date(days[0].dayIndex * MS_PER_DAY));
  const last = format.format(new Date(days[days.length - 1].dayIndex * MS_PER_DAY));
  return `${first} – ${last}`;
}

/** The left edge (%) of a calendar bar starting at `startCol` (0..6). */
export function calendarBarLeftPct(startCol: number): number {
  return (startCol / 7) * 100;
}

/** The width (%) of a calendar bar spanning `span` columns. */
export function calendarBarWidthPct(span: number): number {
  return (span / 7) * 100;
}

/** The top (px) of a calendar bar packed into `lane`. */
export function calendarBarTop(lane: number): number {
  return CALENDAR_ROW_PAD + lane * CALENDAR_LANE_HEIGHT;
}

/** The minimum height (px) of a week row with `laneCount` bars. */
export function calendarWeekRowHeight(laneCount: number): number {
  return CALENDAR_ROW_PAD + Math.max(1, laneCount) * CALENDAR_LANE_HEIGHT + 6;
}

export { weekGrid } from "@/lib/calendar-multiday";
export { calendarEventHue } from "./calendar-view";

/* --------------------------------------------------------------------------- */
/* Loading skeletons                                                           */
/* --------------------------------------------------------------------------- */

/** A month-grid shaped placeholder while a calendar loads. */
export function CalendarSkeleton() {
  return (
    <div
      data-testid="calendar-skeleton"
      aria-busy="true"
      className="overflow-hidden rounded-lg border border-border"
    >
      <div className="grid grid-cols-7 bg-surface">
        {Array.from({ length: 7 }).map((_, index) => (
          <div key={index} className="px-2 py-1">
            <Skeleton variant="block" className="h-3 w-8" />
          </div>
        ))}
      </div>
      {Array.from({ length: 5 }).map((_, row) => (
        <div
          key={row}
          className="grid grid-cols-7 border-t border-border"
          style={{ minHeight: CALENDAR_ROW_PAD + CALENDAR_LANE_HEIGHT + 6 }}
        >
          {Array.from({ length: 7 }).map((_, col) => (
            <div key={col} className="border-r border-border p-1.5 last:border-r-0">
              <Skeleton variant="block" className="h-3 w-5" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** A gantt shaped placeholder while a timeline loads. */
export function TimelineSkeleton() {
  return (
    <div
      data-testid="timeline-skeleton"
      aria-busy="true"
      className="rounded-lg border border-border p-4"
    >
      <Skeleton variant="block" className="mb-3 h-3 w-40" />
      <div className="space-y-3">
        {Array.from({ length: 5 }).map((_, row) => (
          <div key={row} className="flex items-center">
            <Skeleton
              variant="block"
              className="h-4 w-1/3"
              style={{ marginInlineStart: `${row * 12}%` }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A bars/chart shaped placeholder while a chart loads. */
export function ChartSkeleton() {
  return (
    <div
      data-testid="chart-skeleton"
      aria-busy="true"
      className="rounded-lg border border-border p-5"
    >
      <Skeleton variant="block" className="mb-4 h-3 w-1/3" />
      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, row) => (
          <div key={row} className="flex items-center gap-3">
            <Skeleton variant="block" className="h-3 w-32" />
            <Skeleton variant="block" className="h-4 flex-1" />
            <Skeleton variant="block" className="h-3 w-8" />
          </div>
        ))}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------------- */
/* Timeline view                                                               */
/* --------------------------------------------------------------------------- */

export function TimelineView({ loading, ...props }: TimelineProps) {
  return loading ? <TimelineSkeleton /> : <TimelineSurface {...props} />;
}

/* --------------------------------------------------------------------------- */
/* Chart view                                                                  */
/* --------------------------------------------------------------------------- */

export function ChartView({ loading, ...props }: ChartProps) {
  return loading ? <ChartSkeleton /> : <ChartSurface {...props} />;
}

export function CalendarView({ loading, ...props }: CalendarProps) {
  return loading ? <CalendarSkeleton /> : <CalendarSurface {...props} />;
}
