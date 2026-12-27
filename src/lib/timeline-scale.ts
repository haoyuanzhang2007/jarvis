import { type DateEdit, type DateGesture, type TimelineScale, dayIndex, dayKey, localDay, putOnDays } from "./calendar-schedule";
import { MS_PER_DAY } from "./calendar-multiday";
import { readStoredDate, validDay, zonedDateTime, type StoredDate } from "./date-draft";

/** Timeline coordinates are integer wall-clock minutes. All calendar days
 * occupy 1440 units, even through the spring and autumn time changes. */
export const DAY = 1440;
export type MinuteSpan = { start: number; end: number };
export type TimelineDates = { from: StoredDate; until?: StoredDate | null };
const scaleSettings = {
  hours:   { perDay: 1800, step: 15, window: 4, stride: 1, tick: 60 },
  day:     { perDay: 396, step: 60, window: 12, stride: 1, tick: 180 },
  week:    { perDay: 106, step: DAY, window: 45, stride: 7, tick: DAY },
  month:   { perDay: 34, step: DAY, window: 135, stride: 31, tick: DAY },
  quarter: { perDay: 11, step: DAY, window: 396, stride: 91, tick: DAY * 7 },
  year:    { perDay: 3.5, step: DAY, window: 1200, stride: 365, tick: 0 },
};
export function timeAxis(scale: TimelineScale, zoom: number, focus: number) {
  const settings = scaleSettings[scale];
  const days = settings.window * 2;
  const first = focus - settings.window;
  const px = settings.perDay * zoom;
  const from = first * DAY;
  const to = from + days * DAY;
  const width = days * px;
  const x = (minute: number) => ((minute - from) / DAY) * px;
  const minute = (offset: number) => from + (offset / px) * DAY;
  return { ...settings, scale, px, width, first, from, to, x, minute };
}
export type TimeAxis = ReturnType<typeof timeAxis>;
export type TimeLabel = { at: number; left: number; width: number; text: string; weekend: boolean; today: boolean };

export function timeLabels(axis: TimeAxis, weekStart: number, locale: string, today = localDay()) {
  const labels: TimeLabel[] = [];
  const month = new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "short" });
  const weekday = new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "short" });
  const week = new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "short", day: "numeric" });
  let at = axis.from;
  const date = (value: number) => new Date(value * 60_000);
  if (axis.scale === "quarter") at -= ((7 + date(at).getUTCDay() - weekStart) % 7) * DAY;
  if (axis.scale === "year") at -= (date(at).getUTCDate() - 1) * DAY;
  while (at < axis.to) {
    const day = date(at);
    const isHour = axis.tick < DAY && axis.tick > 0;
    const next = axis.tick ? at + axis.tick : Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1) / 60_000;
    const text = !axis.tick ? month.format(day)
      : axis.scale === "quarter" ? week.format(day)
      : isHour ? String(day.getUTCHours()).padStart(2, "0") + ":00"
      : (axis.scale === "week" ? weekday.format(day) + " " : "") + day.getUTCDate();
    const left = Math.max(0, axis.x(at));
    labels.push({
      at, text, left, width: Math.min(axis.width, axis.x(next)) - left,
      weekend: axis.tick > 0 && axis.tick <= DAY && [0, 6].includes(day.getUTCDay()),
      today: axis.tick > 0 && axis.tick <= DAY && Math.floor(at / DAY) === today && (!isHour || at % DAY === 0),
    });
    at = next;
  }
  return labels;
}

export function shiftFocus(day: number, scale: TimelineScale, delta: number) {
  const duration = scale === "month" ? 1 : scale === "quarter" ? 3 : scale === "year" ? 12 : 0;
  if (!duration) return day + delta * scaleSettings[scale].stride;
  const date = new Date(day * MS_PER_DAY);
  const month = date.getUTCMonth() + duration * delta;
  const last = new Date(Date.UTC(date.getUTCFullYear(), month + 1, 0)).getUTCDate();
  return Math.floor(Date.UTC(date.getUTCFullYear(), month, Math.min(last, date.getUTCDate())) / MS_PER_DAY);
}

export function wallMinute(raw: string) {
  return dayIndex(raw) * DAY + (raw.length > 10 ? Number(raw.slice(11, 13)) * 60 + Number(raw.slice(14, 16)) : 0);
}

export function timelineSpan({ from, until }: TimelineDates) {
  const start = wallMinute(from.start);
  const rawEnd = until === undefined ? from.end : until?.start;
  const fallback = from.start.length === 10 ? DAY : 60;
  const end = rawEnd ? wallMinute(rawEnd) + (rawEnd.length === 10 ? DAY : 0) : start + fallback;
  return { start, end: end > start ? end : start + fallback };
}

export function adjustTimeline(span: MinuteSpan, edge: DateGesture, delta: number, step: number) {
  const amount = Math.round(delta / step) * step;
  if (!amount) return span;
  if (edge === "move") return { start: span.start + amount, end: span.end + amount };
  const minimum = Math.min(step, span.end - span.start);
  return edge === "start" ? { start: Math.min(span.end - minimum, span.start + amount), end: span.end } :
    { start: span.start, end: Math.max(span.start + minimum, span.end + amount) };
}

function atMinute(iso: string, value: number, zone?: string) {
  const day = Math.floor(value / DAY);
  if (day < dayIndex("0100-01-01") || day > dayIndex("9999-12-31")) return null;
  if (value === wallMinute(iso)) return iso;
  const key = dayKey(day);
  if (!validDay(key)) return null;
  if (iso.length === 10) return key;
  const time = new Date(value * 60_000).toISOString().slice(11, 16);
  if (!zone) return key + "T" + time + iso.slice(16);
  const converted = zonedDateTime(key, time, zone);
  if (!converted) return null;
  const seconds = iso.slice(16).match(/^:\d{2}(?:\.\d+)?/)?.[0] ?? ":00";
  return converted.slice(0, 16) + seconds + converted.slice(19);
}

function shiftField(date: StoredDate, first: number) {
  const start = atMinute(date.start, first, date.timeZone);
  if (!start) return null;
  if (!date.end) return readStoredDate({ ...date, start });
  const end = atMinute(date.end, wallMinute(date.end) + first - wallMinute(date.start), date.timeZone);
  return end ? readStoredDate({ ...date, start, end }) : null;
}

/** Separate properties keep their own time zones, ranges and display options.
 * Include the untouched property in the comparison to catch concurrent edits. */
export function timelineEdits(
  dates: TimelineDates, span: MinuteSpan, startId: string, endId?: string,
): DateEdit[] | null {
  const { from, until } = dates;
  const prior = timelineSpan(dates);
  if (span.end <= span.start || !Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end)) return null;
  if (endId) {
    const first = shiftField(from, span.start);
    if (!first) return null;
    const edits: DateEdit[] = [{propertyId: startId, before: from, after: first}];
    const template = until ?? readStoredDate({ ...from, end: undefined })!;
    const last = span.end - (template.start.length === 10 ? DAY : 0);
    const changed = !!until || span.end - span.start !== prior.end - prior.start;
    const after = changed ? shiftField(template, last) : null;
    if (changed && !after) return null;
    edits.push({propertyId: endId, before: until ?? null, after});
    return edits;
  }

  const end = from.end ?? from.start;
  const range = !!from.end || span.end - span.start !== prior.end - prior.start;
  const last = span.end - (end.length === 10 ? DAY : 0);
  let after: StoredDate | null;
  if (from.start.length === 10 && end.length === 10) {
    after = putOnDays(from, { start: span.start / DAY, end: last / DAY });
  } else {
    const left = atMinute(from.start, span.start, from.timeZone);
    const right = range ? atMinute(end, last, from.timeZone) : undefined;
    if (!left || right === null) return null;
    after = readStoredDate({ ...from, start: left, end: right });
  }
  return after ? [{propertyId: startId, before: from, after}] : null;
}

export function timelineStep(dates: TimelineDates, axis: TimeAxis) {
  return [dates.from.start, dates.until === undefined ? dates.from.end : dates.until?.start]
    .some(bound => bound?.length === 10) ? DAY : axis.step;
}
