import { MS_PER_DAY } from "./calendar-multiday";
import { readStoredDate, validDay, zonedDateTime, type StoredDate } from "./date-draft";

export type CalendarScale = "month" | "week";
export const timelineScales = ["hours", "day", "week", "month", "quarter", "year"] as const;
export type TimelineScale = (typeof timelineScales)[number];
export type ScheduleConfig = {
  propertyId?: string;
  endPropertyId?: string;
  calendar?: CalendarScale;
  scale?: TimelineScale;
  hideIcon?: boolean;
  showTable?: boolean;
  wrap?: boolean;
};
export type DateEdit = { propertyId: string; before: StoredDate | null; after: StoredDate | null };
export type DateGesture = "start" | "move" | "end";
export type DayRange = { start: number; end: number };

export function readSchedule(value: unknown): ScheduleConfig | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const input = value as Record<string, unknown>;
  const config: ScheduleConfig = {};
  for (const key of ["propertyId", "endPropertyId"] as const) {
    const id = input[key];
    if (typeof id === "string" && /^[\w-]{1,128}$/.test(id)) config[key] = id;
  }
  if (config.endPropertyId === config.propertyId) delete config.endPropertyId;
  if (input.calendar === "week" || input.calendar === "month") config.calendar = input.calendar;
  config.scale = timelineScales.find(v => v === input.scale);
  if (!config.scale) delete config.scale;
  for (const flag of ["hideIcon", "showTable", "wrap"] as const) {
    if (typeof input[flag] === "boolean") config[flag] = input[flag];
  }
  return Object.keys(config).length ? config : undefined;
}

/** A date in a cell is a wall date. Day 1 must not become the previous
 * evening simply because the database is opened in a different zone. */
export function dayIndex(day: string) {
  return Math.floor(Date.parse(day.slice(0, 10) + "T00:00:00Z") / MS_PER_DAY);
}
export function dayKey(index: number) {
  return new Date(index * MS_PER_DAY).toISOString().slice(0, 10);
}
export function localDay(now = new Date()) {
  return Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / MS_PER_DAY);
}
export function dayRange(date: StoredDate): DayRange {
  const start = dayIndex(date.start);
  return { start, end: Math.max(start, dayIndex(date.end ?? date.start)) };
}
export function calendarSpan(value: StoredDate) {
  const { start, end } = dayRange(value);
  return { start: start * MS_PER_DAY, end: (end + 1) * MS_PER_DAY };
}

export function adjustSpan(range: DayRange, edge: DateGesture, delta: number): DayRange {
  if (edge === "start") return { start: Math.min(range.end, range.start + delta), end: range.end };
  if (edge === "end") return { start: range.start, end: Math.max(range.start, range.end + delta) };
  return { start: range.start + delta, end: range.end + delta };
}

/** Keep clock time, precision and display settings, recomputing offsets
 * across DST. A nonexistent wall time is rejected, never silently shifted. */
function atDay(original: string, index: number, timeZone?: string) {
  const day = dayKey(index);
  if (!validDay(day)) return null;
  if (original.slice(0, 10) === day) return original;
  if (original.length === 10 || !timeZone) return day + original.slice(10);
  const revised = zonedDateTime(day, original.slice(11, 16), timeZone);
  if (!revised) return null;
  const seconds = original.slice(16).match(/^:\d{2}(?:\.\d+)?/)?.[0] ?? ":00";
  return revised.slice(0, 16) + seconds + revised.slice(19);
}

export function putOnDays(value: StoredDate | null, range: DayRange): StoredDate | null {
  if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.end < range.start ||
      range.start < dayIndex("0100-01-01") || range.end > dayIndex("9999-12-31")) return null;
  const base = value ?? { start: dayKey(range.start) };
  const start = atDay(base.start, range.start, base.timeZone);
  if (!start) return null;
  const result = { ...base, start };
  if (base.end || range.end !== range.start) {
    const end = atDay(base.end ?? base.start, range.end, base.timeZone);
    if (!end) return null;
    result.end = end;
  }
  return readStoredDate(result);
}

export function dateEqual(a: StoredDate | null, b: StoredDate | null): boolean {
  if (!a || !b) return a === b;
  return a.start === b.start && a.end === b.end && a.timeZone === b.timeZone &&
    a.display === b.display && a.allDay === b.allDay;
}

/** Replace the date fields without losing reminders or other cell metadata. */
export function updatedDateValue(value: unknown, date: NonNullable<DateEdit["after"]>) {
  const kept: Record<string, unknown> = value && typeof value === "object" && !Array.isArray(value)
    ? { ...value } : {};
  for (const field of ["start", "end", "allDay", "timeZone", "display"]) delete kept[field];
  return { ...kept, ...date };
}

export function undoSchedule(edits: DateEdit[]): DateEdit[] {
  return edits.map(({ propertyId, before, after }) => ({ propertyId, before: after, after: before }));
}
