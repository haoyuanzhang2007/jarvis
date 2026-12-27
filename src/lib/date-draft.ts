import { isValidTimeZone, parseDateValue, type DateValue } from "./date-range";

export type DateStyle = "long" | "short" | "numeric" | "iso";
export type StoredDate = DateValue & { display?: DateStyle };
export type DateDraft = {
  start: string;
  end: string;
  fromTime: string;
  toTime: string;
  range: boolean;
  timed: boolean;
  zone: string;
  display: DateStyle;
};

export type DateDefaults = { timeZone?: string; allDay?: boolean; allowRange?: boolean };
export const dateStyles = ["long", "short", "numeric", "iso"] as const;
const two = (n: number) => String(n).padStart(2, "0");

export function datePartsIn(instant: Date, zone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
    minute: "2-digit", hourCycle: "h23", timeZone: zone,
  }).formatToParts(instant);
  const read = (name: string) => parts.find(part => part.type === name)!.value;
  return read("year").padStart(4, "0") + "-" + read("month") + "-" + read("day") +
    "T" + read("hour") + ":" + read("minute");
}

export function makeDateDraft(
  value: StoredDate | null, defaults: DateDefaults, now: Date, localZone: string,
): DateDraft {
  const zone = [value?.timeZone, defaults.timeZone, localZone].find(isValidTimeZone) ?? "UTC";
  const start = value?.start ?? datePartsIn(now, zone).slice(0, 10);
  const end = value?.end ?? start;
  const fromTime = start.slice(11, 16) || "09:00";
  return {
    start: start.slice(0, 10),
    end: end.slice(0, 10),
    fromTime,
    toTime: end.slice(11, 16) || fromTime,
    range: Boolean(value?.end),
    timed: value ? !(value.allDay ?? !start.includes("T")) : defaults.allDay === false,
    zone,
    display: value?.display ?? "long",
  };
}

export function validDay(day: string): boolean {
  return day.length === 10 && day >= "0100-01-01" && parseDateValue(day).ok;
}

// Preserve the wall date for the database's day-based views and attach the
// actual offset for sorting. Round-tripping rejects times skipped by DST.
export function zonedDateTime(day: string, time: string, zone: string): string | null {
  if (!validDay(day) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) || !isValidTimeZone(zone)) return null;
  const target = day + "T" + time;
  const wall = Date.parse(target + ":00Z");
  let instant = wall;
  for (let i = 0; i < 4; i++) {
    const local = datePartsIn(new Date(instant), zone);
    if (local === target) {
      const offset = (wall - instant) / 60000;
      if (!offset) return target + ":00Z";
      const minutes = Math.abs(offset);
      return target + ":00" + (offset < 0 ? "-" : "+") + two(Math.floor(minutes / 60)) + ":" + two(minutes % 60);
    }
    instant += wall - Date.parse(local + ":00Z");
  }
  return null;
}

export function storeDate(draft: DateDraft, defaults: DateDefaults = {}): StoredDate | null {
  const { start, end, fromTime, toTime, zone, display, range, timed } = draft;
  if (!validDay(start) || (range && !validDay(end))) return null;
  const from = timed ? zonedDateTime(start, fromTime, zone) : start;
  const to = timed && range ? zonedDateTime(end, toTime, zone) : end;
  if (!from || !to || (range && Date.parse(from) > Date.parse(to))) return null;
  return {
    start: from,
    ...(range ? { end: to } : {}),
    ...(timed || range || defaults.allDay !== undefined ? { allDay: !timed } : {}),
    ...(timed || defaults.timeZone ? { timeZone: zone } : {}),
    ...(display === "long" ? {} : { display }),
  };
}

export function selectDay(draft: DateDraft, bound: "start" | "end", day: string): DateDraft {
  const next = { ...draft, [bound]: day };
  if (!next.range) next.end = next.start;
  else if (next.end < next.start) {
    if (bound === "start") next.end = next.start;
    else [next.start, next.end] = [next.end, next.start];
  }
  return next;
}

// A table usually displays the same locale and style in every date cell.
// Building an ICU formatter for each newly visible row stalls fast scrolling.
const dayFormatters = new Map<string, Intl.DateTimeFormat>();
export function labelDate(day: string, locale: string, style: DateStyle = "long"): string {
  if (!validDay(day)) return day;
  if (style === "iso") return day;
  const key = style + "/" + locale;
  let formatter = dayFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      year: "numeric", month: style === "numeric" ? "2-digit" : style,
      day: style === "numeric" ? "2-digit" : "numeric", timeZone: "UTC",
    });
    if (dayFormatters.size >= 24) dayFormatters.clear();
    dayFormatters.set(key, formatter);
  }
  return formatter.format(new Date(day + "T00:00:00Z"));
}

export function dateCellLabel(value: StoredDate, locale: string): string {
  const part = (iso: string) => labelDate(iso.slice(0, 10), locale, value.display) +
    (value.allDay !== true && iso.includes("T") ? " " + iso.slice(11, 16) : "");
  return part(value.start) + (value.end && value.end !== value.start ? " → " + part(value.end) : "");
}

export function readStoredDate(value: unknown): StoredDate | null {
  const parsed = parseDateValue(value);
  if (!parsed.ok) return null;
  const source = typeof value === "string" ? { start: value } : value as StoredDate;
  // parseDateValue normalizes a missing end to start for range comparisons.
  // Only an explicit end should turn the editor's End date switch on.
  const stored: StoredDate = { ...parsed.value };
  if (!source.end) delete stored.end;
  if (source.display && dateStyles.includes(source.display)) stored.display = source.display;
  return stored;
}
