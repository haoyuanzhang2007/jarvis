import {
  datePartsIn,
  labelDate,
  readStoredDate,
  validDay,
  zonedDateTime,
  type StoredDate,
} from "./date-draft";
import { isValidTimeZone } from "./date-range";
import { suggestedDates } from "./mention-trigger";

export const dateFormats = ["full", "short", "mdy", "dmy", "ymd", "relative"] as const;
export const clockFormats = ["hidden", "12", "24"] as const;
export type InlineDateFormat = typeof dateFormats[number];
export type InlineClockFormat = typeof clockFormats[number];
export type InlineDateValue = StoredDate & {
  format: InlineDateFormat;
  clock: InlineClockFormat;
  timeZone: string;
  /** Minutes before the start. Day offsets use 9am on the earlier local day. */
  reminder?: number;
};
export const allDayOffsets = [0, 1440, 2880, 10080] as const;
export const timedOffsets = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080] as const;

export function dayOffset(day: string, count: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function readInlineDate(value: unknown): InlineDateValue | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as InlineDateValue;
  if (typeof raw.start !== "string" || raw.start.length > 40 || !isValidTimeZone(raw.timeZone)) return null;
  const date = readStoredDate(raw);
  if (!date || !validDay(date.start.slice(0, 10))) return null;
  const timed = date.start.includes("T");
  if (date.end && date.end.includes("T") !== timed) return null;
  const offsets: readonly number[] = timed ? timedOffsets : allDayOffsets;
  return {
    ...date,
    allDay: !timed,
    timeZone: raw.timeZone,
    format: dateFormats.includes(raw.format) ? raw.format : "ymd",
    clock: clockFormats.includes(raw.clock) ? raw.clock : "12",
    ...(raw.reminder !== undefined && offsets.includes(raw.reminder) ? { reminder: raw.reminder } : {}),
  };
}

export function reminderInstant(date: InlineDateValue): number | null {
  const {reminder, start, timeZone} = date;
  if (reminder === undefined) return null;
  const day = start.slice(0, 10);
  const days = Math.floor(reminder / 1440);
  // A day across a DST boundary may last 23 or 25 hours. Only short alarms
  // are elapsed time. Recompute offsets from the zone instead of trusting HTML.
  const local = days || !start.includes("T")
    ? zonedDateTime(dayOffset(day, -days), "09:00", timeZone)
    : zonedDateTime(day, start.slice(11, 16), timeZone);
  if (!local) return null;
  return Date.parse(local) - (days ? 0 : reminder * 60_000);
}

export function dateText(day: string, format: InlineDateFormat, locale: string, today?: string) {
  if (!validDay(day)) return day;
  const [year,month,num] = day.split("-");
  switch (format) {
    case "ymd": return [year,month,num].join("/");
    case "mdy": return [month,num,year].join("/");
    case "dmy": return [num,month,year].join("/");
    case "short": return labelDate(day,locale,"short");
    case "full": return labelDate(day,locale,"long");
    case "relative": {
      if (today && validDay(today)) {
        const days = (Date.parse(day)-Date.parse(today)) / 86_400_000;
        if (Math.abs(days) <= 1) return new Intl.RelativeTimeFormat(locale,{numeric:"auto"}).format(days,"day")
          .replace(/^./u,first=>first.toLocaleUpperCase(locale));
        if (Math.abs(days) < 7)
          return new Intl.DateTimeFormat(locale,{weekday:"long",timeZone:"UTC"}).format(new Date(day+"T12:00:00Z"));
      }
      return labelDate(day,locale,"short");
    }
  }
}

export function clockText(time: string, format: InlineClockFormat) {
  if (format === "hidden") return "";
  if (format === "24") return time;
  const [hour, min] = time.split(":");
  return String(Number(hour) % 12 || 12) + ":" + min + (Number(hour) >= 12 ? " PM" : " AM");
}

export function parseClock(raw: string) {
  const match = /^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|上午|下午)?$/i.exec(raw.trim());
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] || "00";
  if (Number(minute) > 59 || hour > 23) return null;
  if (match[3]) {
    if (hour > 12 || hour < 1) return null;
    hour = hour % 12 + (/pm|下午/i.test(match[3]) ? 12 : 0);
  }
  return String(hour).padStart(2,"0")+":"+minute;
}

export function parseCalendarInput(raw: string, format: InlineDateFormat, today: string) {
  const text = raw.trim();
  if (validDay(text)) return text;
  const match = /^(\d{1,4})[-./年](\d{1,2})[-./月](\d{1,4})日?$/.exec(text);
  if (match) {
    const [,a,b,c] = match;
    const [y,m,d] = a.length===4 ? [a,b,c] : format==="dmy" ? [c,b,a] : [c,a,b];
    const day = [y,m.padStart(2,"0"),d.padStart(2,"0")].join("-");
    return validDay(day) ? day : null;
  }
  if (/^[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}$/.test(text)) {
    const stamp = Date.parse(text+" UTC");
    if (Number.isFinite(stamp) && new Date(stamp).getUTCDate() === Number(text.match(/\d+/)?.[0]))
      return new Date(stamp).toISOString().slice(0,10);
  }
  if (/^(?:today|tomorrow|yesterday|明天|今天|昨天|下周|next week|(?:next )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:下|本)?(?:周|星期)[一二三四五六日天])$/i.test(text))
    return suggestedDates(text,today,"en")[0]?.id ?? null;
  return null;
}

export function inlineDateLabel(value: InlineDateValue, locale:string, today?:string) {
  const part=(stamp:string, withDay:boolean)=>{
    const day = withDay ? dateText(stamp.slice(0,10),value.format,locale,today) : "";
    const time = stamp.includes("T") ? clockText(stamp.slice(11,16),value.clock) : "";
    return [day,time].filter(Boolean).join(" ");
  };
  const first=part(value.start,true);
  if (!value.end || value.end===value.start) return first;
  const last=part(value.end,value.end.slice(0,10)!==value.start.slice(0,10));
  return last ? first+" → "+last : first;
}

export type DateOption = {
  type: "date";
  id: string;
  label: string;
  hint?: string;
  value: InlineDateValue;
};

export function dateOptions(query: string, now: Date, timeZone: string, locale: string): DateOption[] {
  const zh=locale.startsWith("zh");
  const today = datePartsIn(now,timeZone).slice(0,10);
  const reminder=/^(?:remind(?:er)?(?:\s+me)?\b|提醒我?)\s*/i.exec(query);
  const prefix=/^(?:r|re|rem|remi|remin|提)$/i.test(query);
  const term = query.slice(reminder?.[0].length ?? 0).trim();
  const after = /^(?:in\s+)?(\d{1,4})\s*(hours?|hrs?|h|minutes?|mins?|m|小时|分钟)(?:后)?$/i.exec(term);
  const timeMatch = /(?:^|\s|(?<=[天日]))(?:at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm|上午|下午)|\d{1,2}:\d{2})$/i.exec(term);
  const dateQuery = term.slice(0,timeMatch?.index ?? term.length).trim();
  let time = timeMatch ? parseClock(timeMatch[1]) : null;
  if (timeMatch && !time) return [];
  let day = dateQuery ? parseCalendarInput(dateQuery,"ymd",today) : today;
  const match = !day ? suggestedDates(dateQuery,today,locale)[0] : null;
  if (after) {
    const quantity = Number(after[1]) * (/^(h|小)/i.test(after[2]) ? 60 : 1);
    const target = datePartsIn(new Date(now.getTime()+quantity*60_000),timeZone);
    day = target.slice(0,10);
    time=target.slice(11);
  }
  const reminderOnly=!!reminder || prefix || !!after;
  const defaultReminder = !term || prefix;
  day ??= match?.id ?? (prefix ? today : null);
  if(!day) return [];
  const result:DateOption[]=[];
  const date: InlineDateValue = { start: day, allDay: !time, timeZone, format: "ymd", clock:"12" };
  if (time) {
    const instant = zonedDateTime(day,time,timeZone);
    if(!instant) return [];
    date.start=instant;
  }
  if(!reminderOnly) {
    const label = inlineDateLabel({...date,format:"relative"},locale,today);
    result.push({type:"date",id:day,label: match?.hint && !time ? match.hint : label,value:date});
  }
  const dueDay = defaultReminder ? dayOffset(today,1) : day;
  const dueTime = defaultReminder ? "09:00" : time;
  const stamp = dueTime ? zonedDateTime(dueDay,dueTime,timeZone) : dueDay;
  if(stamp){
    const value = {...date,start:stamp,allDay:!dueTime,reminder:0};
    result.push({
      id:dueDay,type:"date",label:zh?"提醒我":"Remind me",value,
      hint:defaultReminder ? (zh?"明天上午 9 点":"Tomorrow 9am") : inlineDateLabel(value,locale),
    });
  }
  return result;
}
