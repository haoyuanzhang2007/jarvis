import { labelDate, validDay } from "./date-draft";
import { parseMentionQuery, type MentionQueryKind } from "./mentions";
import { t } from "./i18n";

export type MentionTrigger = {
  length: number;
  marker: "@" | "[[" | "+";
  kind: MentionQueryKind;
  query: string;
};

const pinyinDates = new Map([
  ["jintian", "今天"], ["mingtian", "明天"], ["zuotian", "昨天"],
  ["xiazhou", "下周"], ["tixing", "提醒"], ["tixingwo", "提醒我"],
]);

/** For a local preview only. Never replace the user's text or send the
 * unconfirmed syllables to a workspace search. */
export function previewMentionQuery(prefix: string, marked: string) {
  const syllables = marked.trimStart().replace(/([a-z])['’](?=[a-z])/gi, "$1");
  return prefix + (pinyinDates.get(syllables.toLowerCase()) ?? syllables);
}

/** A trailing query, measured in the editor's UTF-16 offsets. */
export function mentionTrigger(before: string): MentionTrigger | null {
  const tail = before.slice(-104);
  const pages = /(\[\[|【【|［［)([^\r\n\t\[\]［］【】\uFFFC]{0,96})$/u.exec(tail);
  if (pages && !/[@＠]/u.test(pages[2])) {
    return { marker: "[[", query: pages[2].trim(), kind: "page", length: pages[0].length };
  }
  const plus = /(?:^|\s)([+＋])([^+＋\r\n\t\uFFFC@＠\[\]]{0,96})$/u.exec(tail);
  if (plus && !/^[\s=+\d./-]/u.test(plus[2])) {
    return { marker: "+", query: plus[2].trim(), kind: "page", length: 1 + plus[2].length };
  }
  const normalized = tail.replaceAll("＠", "@");
  // Date/time separators are valid inside a date mention. Keep them out
  // of the general tokenizer so an ordinary @page ends at punctuation.
  const date = /(?:^|\s)(@(?:(?:date|日期)\s+)?(?=[^@\s][^@]{0,94}[:/])[\p{L}\d:/ .-]{1,96})$/u.exec(normalized);
  if (date && /(?:\d:\d*|\d\/\d*)/.test(date[1])) {
    return { marker:"@", length:date[1].length, kind:"date",
      query:date[1].slice(1).replace(/^(?:date|日期)\s+/i,"").trim() };
  }
  const mention = parseMentionQuery(normalized, normalized.length);
  if (!mention || normalized.length - mention.from > 97 ||
      normalized[mention.from - 1] === "@" || /^\s/.test(normalized.slice(mention.from + 1))) return null;
  const zh = /^(日期|页面|成员)(?:\s+(.*))?$/.exec(mention.query);
  return {
    marker: "@", length: mention.to - mention.from,
    query: zh ? (zh[2] ?? "") : mention.query,
    kind: zh ? (zh[1] === "日期" ? "date" : zh[1] === "页面" ? "page" : "user") : mention.kind,
  };
}

function addDays(day: string, offset: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const zhWeekdays = "日一二三四五六";

export function suggestedDates(query: string, today: string, locale: string) {
  const q = query.trim().toLowerCase();
  const make = (day: string, hint?: string) => ({
    id: day, label: labelDate(day, locale), hint, type: "date" as const,
  });
  if (validDay(q)) return [make(q)];
  const weekday = weekdays.indexOf(q.replace(/^next\s+/, ""));
  const cn = /^(?:下|本)?(?:周|星期)([一二三四五六日天])$/u.exec(q);
  if (weekday >= 0 || cn) {
    const index = cn ? zhWeekdays.indexOf(cn[1] === "天" ? "日" : cn[1]) : weekday;
    const diff = (index + 7 - new Date(today + "T00:00:00Z").getUTCDay()) % 7;
    return [make(addDays(today, diff || (q.startsWith("next ") || q.startsWith("下") ? 7 : 0)))];
  }
  const offsets = [
    [0, t(locale, "today"), "today 今天 今日"],
    [1, t(locale, "tomorrowWord"), "tomorrow 明天 明日"],
    [7, t(locale, "nextWeek"), "next week 下周 下星期"],
    [-1, t(locale, "yesterday"), "yesterday 昨天 昨日"],
  ] as const;
  return offsets.flatMap(([n, hint, terms]) => {
    const item = make(addDays(today, n), hint);
    return (!q && n >= 0) || (q && [terms, hint, item.label, item.id].some(text => text.toLowerCase().includes(q)))
      ? [item] : [];
  });
}

export type NewMentionPage = {
  parentId: string | null;
  database: boolean;
  title: string;
  from: number;
  to: number;
};
