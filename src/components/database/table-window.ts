/**
 * Coordinates are relative to the start of a table body, not its scroll
 * container. The document scrolls vertically and the grid scrolls across.
 */
export const windowThreshold = 48;
export const tallRowThreshold = 24;
const buffer = 7;

export type WindowBounds = { start: number; end: number };
export type RowPart =
  | { type: "row"; index: number }
  | { type: "gap"; key: string; start: number; end: number; height: number };

export function rowOffsets(
  keys: readonly string[],
  measured: ReadonlyMap<string, number>,
  estimate: number,
) {
  const offsets = new Array<number>(keys.length + 1);
  offsets[0] = 0;
  for (let i = 0; i < keys.length; i++) {
    const actual = measured.get(keys[i]);
    offsets[i + 1] = offsets[i] + (actual && actual > 0 ? actual : estimate);
  }
  return offsets;
}

export function firstRow(offsets: readonly number[], y: number) {
  let lo = 0,
    hi = offsets.length - 1;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (offsets[mid + 1] <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A smaller inner window lets a normal wheel tick reuse the previous rows. */
export function tableWindow(
  offsets: readonly number[],
  top: number,
  bottom: number,
  prev?: WindowBounds,
  threshold = windowThreshold,
): WindowBounds {
  const count = offsets.length - 1;
  if (count <= threshold) return { start: 0, end: count };
  const first = firstRow(offsets, top),
    last = firstRow(offsets, bottom);
  if (
    prev &&
    prev.end <= count &&
    first >= prev.start + Math.min(prev.start, 3) &&
    last <= prev.end - Math.min(count - prev.end, 3) &&
    prev.end - prev.start <= last - first + 2 * buffer + 7
  )
    return prev;
  return {
    start: Math.max(0, first - buffer),
    end: Math.min(count, last + buffer + 1),
  };
}

/** Keep focus and dragging rows in their natural position, even when a
 * scrollbar thumb jump puts a thousand rows between them and the viewport. */
export function rowParts(
  offsets: readonly number[],
  bounds: WindowBounds,
  pinned: readonly number[],
): RowPart[] {
  const count = offsets.length - 1;
  const result: RowPart[] = [];
  const keep = new Set(pinned.filter((i) => i >= 0 && i < count));
  for (let i = bounds.start; i < Math.min(bounds.end, count); i++) keep.add(i);
  let cursor = 0;
  const gap = (to: number) => {
    if (cursor < to)
      result.push({
        type: "gap",
        // The edge away from the moving window stays fixed. React can
        // resize each spacer in place even with focus pinned offscreen.
        key: "gap:" + (to <= bounds.start ? cursor : to),
        start: cursor,
        end: to,
        height: offsets[to] - offsets[cursor],
      });
  };
  for (const i of [...keep].sort((a, b) => a - b)) {
    gap(i);
    result.push({ type: "row", index: i });
    cursor = i + 1;
  }
  gap(count);
  return result;
}

/** Meet the visible range first, then prepare the next wheel step in small
 * batches. A scroll jump must never wait for an animation frame to start
 * mounting rows at the destination. */
export function advanceTableWindow(
  offsets: readonly number[],
  top: number,
  bottom: number,
  previous: WindowBounds,
  direction: 1 | -1,
  initial = false,
) {
  const count = offsets.length - 1;
  const floor = firstRow(offsets, top);
  const ceil = Math.min(count, firstRow(offsets, bottom) + 1);
  const exposed = floor < previous.start || ceil > previous.end;
  if (count <= windowThreshold || bottom < 0 || floor >= count) {
    return { window: tableWindow(offsets, top, bottom), exposed, more: false };
  }
  // On a fresh page the table starts below the title and controls. Draw
  // the visible rows and one small buffer before the first scroll. A tall
  // viewport, short rows or zooming out can still require more than 16.
  if (initial && top <= 0) {
    const end = Math.min(count, ceil + 4);
    const reuse = previous.start === 0 && previous.end <= count &&
      previous.end >= ceil + 2 && previous.end <= end + 2;
    return { window: reuse ? previous : { start: 0, end }, exposed, more: false };
  }
  // About one viewport ahead absorbs full-screen wheel steps. Keep a few
  // rows behind for changes of direction and wrapped row corrections.
  // A jump back to the first page ends with an upward delta. At either
  // edge the next wheel gesture can only expose rows in the other direction.
  const atStart = floor === 0,
    atEnd = ceil === count;
  const forward = atStart || (!atEnd && direction === 1);
  const ahead = Math.min(
    28,
    Math.max(atStart || atEnd ? 24 : 20, ceil - floor + 3),
  );
  const target = {
    start: Math.max(0, floor - (forward ? buffer : ahead)),
    end: Math.min(count, ceil + (forward ? ahead : buffer)),
  };
  // A trackpad delivers many small deltas. Reuse a painted group until
  // enough rows have accumulated to justify the layout and reflow cost.
  // Never retain an old range after filtering or a large viewport resize.
  const slack = 4;
  if (
    !exposed &&
    previous.end <= count &&
    previous.start <= target.start + slack &&
    previous.end >= target.end - slack &&
    previous.end - previous.start <= ceil - floor + ahead + buffer + slack
  ) {
    return { window: previous, exposed: false, more: false };
  }
  // Avoid remounting an entire screen on every fast wheel event. A large
  // jump must fill all visible rows even when none of the old window remains.
  // Only speculative rows are batched. Each row has its own cell controls
  // and WebKit lays out the table on each commit.
  const step = 4;
  const start = Math.max(target.start, Math.min(floor, previous.start - step));
  const end = Math.min(target.end, Math.max(ceil, previous.end + step));
  const more = start > target.start || end < target.end;
  return { window: { start, end }, exposed, more };
}
