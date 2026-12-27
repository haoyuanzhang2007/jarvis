/** Per-device page counts. Keys are local calendar dates, not rolling 24-hour
 * intervals. A DST transition must not move a view to the day before. */
export const viewRanges = [7, 28, 90, "all"] as const;
export type ViewRange = (typeof viewRanges)[number];
export type PageViews = {
  disabled: boolean;
  last: number | null;
  days: Record<string, number>;
};

export function localDay(date: Date) {
  return [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function emptyViews(): PageViews {
  return { disabled: false, last: null, days: {} };
}

export function pageVisit(previous: PageViews, when: Date): PageViews {
  if (previous.disabled) return previous;
  const day = localDay(when);
  return {
    disabled: false,
    last: when.getTime(),
    days: { ...previous.days, [day]: (previous.days[day] ?? 0) + 1 },
  };
}

export function viewBuckets(views: PageViews, range: ViewRange, now: Date) {
  const today = localDay(now);
  const known = Object.keys(views.days)
    .filter((date) => date <= today)
    .sort();
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (range === "all" && known.length)
    first.setTime(Date.parse(known[0] + "T12:00:00"));
  else first.setDate(first.getDate() - (range === "all" ? 27 : range - 1));
  const points: { date: string; count: number }[] = [];
  // Keep long-lived workspaces compact. The All time graph switches to
  // calendar months, then years, preserving all counts.
  const elapsed = (now.getTime() - first.getTime()) / 86400000;
  const interval = elapsed > 3650 ? "year" : elapsed > 91 ? "month" : "day";
  const key = (s: string) =>
    s.slice(0, interval === "year" ? 4 : interval === "month" ? 7 : 10);
  const counts = new Map<string, number>();
  for (const d of known)
    counts.set(key(d), (counts.get(key(d)) ?? 0) + views.days[d]);
  if (interval !== "day") first.setDate(1);
  if (interval === "year") first.setMonth(0);
  while (localDay(first) <= today && points.length < 256) {
    const date = localDay(first);
    points.push({ date, count: counts.get(key(date)) ?? 0 });
    if (interval === "year") first.setFullYear(first.getFullYear() + 1);
    else if (interval === "month") first.setMonth(first.getMonth() + 1);
    else first.setDate(first.getDate() + 1);
  }
  return {
    points,
    interval,
    total: points.reduce((sum, p) => sum + p.count, 0),
  };
}

/** Scale the two series for this device. There is at most one local viewer
 * per period, even when a page is opened several times in one day. */
export function viewPlot(points: { count: number }[]) {
  const peak = Math.max(1, ...points.map((point) => point.count));
  const step = Math.ceil(peak / 4);
  const rows = Math.ceil(peak / step);
  const max = rows * step;
  const ticks = Array.from({ length: rows }, (_, i) => (i + 1) * step);
  const x = (i: number) =>
    points.length < 2 ? 50 : (100 * i) / (points.length - 1);
  const y = (n: number) => 100 - (100 * n) / max;
  const line = (unique: boolean) =>
    points
      .map(
        ({ count }, i) => x(i) + "," + y(unique ? Math.min(count, 1) : count),
      )
      .join(" ");
  const count = points.length >= 14 ? 4 : points.length >= 5 ? 3 : 1;
  const labels = Array.from({ length: count }, (_, i) =>
    Math.round(((i + 0.5) * (points.length - 1)) / count),
  );
  return { ticks, x, y, labels, views: line(false), viewers: line(true) };
}
