import { suggestedDates } from "./mention-trigger";
import { labelDate } from "./date-draft";
import { commentMentionToken } from "./comment-body";

/** Resolve relative terms once against the local calendar. A stored comment
 * must still refer to the same day when it is opened tomorrow. */
export function commentDates(query: string, locale: string, now = new Date()) {
  const zh = locale.startsWith("zh");
  const two = (n: number) => String(n).padStart(2, "0");
  const today = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join("-");
  const text = query.trim().toLowerCase();
  const timed = /^(.*?)\s+([01]?\d|2[0-3])(?::([0-5]\d))?\s*(am|pm)?$/i.exec(text);
  const hour = Number(timed?.[2]);
  if (timed?.[4] && (hour === 0 || hour > 12)) return [];
  const time = timed ? two(timed[4] ? hour % 12 + (timed[4] === "pm" ? 12 : 0) : hour) + ":" + (timed[3] ?? "00") : "";
  function make(day: string, hint?: string, at = "") {
    const date = day + (at ? "T" + at : "");
    const label = labelDate(day, locale, "short") + (at ? " " + at : "");
    return {
      id: "date-" + date, category: "date" as const,
      label: hint || label, hint: hint ? labelDate(day, locale, "numeric") + (at ? " " + at : "") : undefined,
      token: commentMentionToken({ type: "date", id: date, label }),
    };
  }
  if (text) {
    return suggestedDates(timed?.[1] ?? text, today, locale).map(
      item => make(item.id, item.hint, time),
    );
  }
  const tuesday = suggestedDates("next tuesday", today, locale)[0].id;
  return [
    make(today, zh ? "今天" : "Today"),
    make(tuesday, zh ? "下周二下午 3 点" : "Next Tuesday 3pm", "15:00"),
  ];
}
