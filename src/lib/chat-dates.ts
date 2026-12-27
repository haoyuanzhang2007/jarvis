import { visitPeriod } from "./search-preview";

/** Use local calendar boundaries for groups and elapsed time for short labels. */
export function chatDate(
  updatedAt: Date | string | undefined,
  now: Date,
  locale: string,
) {
  const at = updatedAt ? new Date(updatedAt) : null;
  if (!at || !Number.isFinite(+at)) return { group: "Recent", time: "" };
  const group = visitPeriod(+at, now);
  const minutes = Math.floor(Math.max(0, +now - +at) / 60_000);
  const zh = locale.startsWith("zh");
  if (minutes < 1) return { group, time: zh ? "刚刚" : "Now" };
  if (minutes < 60) return { group, time: minutes + (zh ? "分钟" : "m") };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { group, time: hours + (zh ? "小时" : "h") };
  return {
    group,
    time: at.toLocaleDateString(locale, {
      month: "short",
      day: "numeric",
      ...(at.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
    }),
  };
}
