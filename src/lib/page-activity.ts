/** Display the last committed edit, including the year only for older pages. */
export function activityTime(at: string, now: number, locale: string) {
  const zh = locale.startsWith("zh");
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return "";
  const age = Math.max(0, Math.floor((now - date.getTime()) / 60_000));
  if (age === 0) return zh ? "刚刚" : "just now";
  if (age < 60) return zh ? age + " 分钟前" : age + "m ago";
  const hours = Math.floor(age / 60);
  if (hours < 24) return zh ? hours + " 小时前" : hours + "h ago";
  const days = Math.floor(hours / 24);
  if (days < 7) return zh ? days + " 天前" : days + "d ago";
  return date.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === new Date(now).getFullYear()
      ? {}
      : { year: "numeric" }),
  });
}

export function activityLabel(at: string, now: number, locale: string) {
  const time = activityTime(at, now, locale);
  if (!time) return locale.startsWith("zh") ? "活动" : "Activity";
  return locale.startsWith("zh") ? time + "编辑" : "Edited " + time;
}
