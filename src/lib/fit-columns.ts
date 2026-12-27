import { estimateTextWidth } from "./text-measure";

/**
 * Leave short cells unwrapped when possible, then share the rest between
 * text columns. A single long URL should not crowd out an entire column.
 * Round by largest remainder so a fitted grid doesn't overflow by one pixel.
 */
export function fitColumns(available: number, needs: readonly number[], min = 48, max = Infinity): number[] {
  if (!needs.length) return [];
  const count = needs.length;
  const width = Math.min(max * count, Math.max(min * count,
    Number.isFinite(available) ? Math.floor(available) : 0));
  const preferred = needs.map(n => Number.isFinite(n) ? Math.max(min, Math.min(max, width, Math.ceil(n))) : min);
  const readable = Math.max(min, Math.min(150, .75 * width / count));
  const compact = preferred.map(n => Math.min(n, readable));
  const total = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0);
  // Don't clip dates or a short column heading just to give prose extra space.
  const fits = total(preferred) <= width;
  const base = fits ? preferred : total(compact) <= width ? compact : compact.map(() => min);
  const limit = fits ? preferred.map(() => max) : preferred;
  const weight = preferred.map((n, i) => Math.sqrt(fits ? n : n - base[i]));
  const out = base.slice();
  let left = width - total(out);
  let open = out.map((_, i) => i).filter(i => weight[i] > 0 && out[i] < limit[i]);
  while (left > 0.001 && open.length) {
    const unit = left / total(open.map(i => weight[i]));
    for (const i of open) out[i] = Math.min(limit[i], out[i] + unit * weight[i]);
    left = width - total(out);
    open = open.filter(i => out[i] < limit[i]);
  }
  const rounded = out.map(Math.floor);
  const priority = out.map((n, i) => ({ i, part: n - rounded[i] })).sort((a, b) => b.part - a.part);
  for (let n = width - total(rounded); n > 0; n--) rounded[priority[n - 1].i]++;
  return rounded;
}

/** One canvas and one style read per font, only for content-fitted tables. */
export function lineMeasure(element: Element | null, fallback = 16) {
  const style = element && getComputedStyle(element);
  const size = style ? parseFloat(style.fontSize) || fallback : fallback;
  const context = element?.ownerDocument.createElement("canvas").getContext("2d");
  if (context && style) context.font = style.fontWeight + " " + size + "px " + style.fontFamily;
  const cache = new Map<string, number>();
  return (text: string) => {
    const known = cache.get(text);
    if (known != null) return known;
    let width = 0;
    for (const line of text.split(/\r?\n/)) {
      // Widths beyond this point count as prose even on a wide desktop.
      if (line.length > 512) { width = 4096; break; }
      width = Math.max(width, context?.measureText(line).width ?? estimateTextWidth(line, { fontScale: size }));
    }
    if (cache.size < 2048 && text.length <= 512) cache.set(text, width);
    return width;
  };
}

/** Moving an internal divider preserves the grid's total width. Start with
 * the immediate neighbour, only involving further columns if it reaches a
 * limit. The outside edge can change the total. Always use the widths from
 * the start of the gesture so the result doesn't depend on pointer speed. */
export function moveDivider(
  widths: readonly number[], column: number, delta: number, min = 48, max = Infinity,
): number[] {
  const next = widths.slice();
  const change = Math.max(min - next[column], Math.min(max - next[column], Math.round(delta)));
  if (column === next.length - 1) {
    next[column] += change;
    return next;
  }
  let remaining = change;
  for (let i = column + 1; i < next.length && remaining; i++) {
    const take = Math.max(next[i] - max, Math.min(remaining, next[i] - min));
    next[i] -= take;
    next[column] += take;
    remaining -= take;
  }
  return next;
}
