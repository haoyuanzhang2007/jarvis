import { visibleRange } from "./virtual-list";

export const COMMAND_HEADING_HEIGHT = 30;
export const COMMAND_ROW_HEIGHT = 36;
export const COMMAND_LIST_PADDING = 4;
export const COMMAND_WINDOW_THRESHOLD = 30;

export type CommandGroupLayout = {
  /** Index into the flattened, keyboard-accessible list. */
  offset: number;
  count: number;
  /** First row's Y coordinate, including padding and every preceding header. */
  rowTop: number;
};

export function commandGroups(
  counts: readonly number[],
  rowHeight = COMMAND_ROW_HEIGHT,
  { padding = COMMAND_LIST_PADDING, heading = COMMAND_HEADING_HEIGHT, gap = 0 } = {},
) {
  let offset = 0;
  return counts.map((count, index): CommandGroupLayout => {
    const rowTop = padding + (index + 1) * heading + index * gap + offset * rowHeight;
    const group = { offset, count, rowTop };
    offset += count;
    return group;
  });
}

/** Keep the active descendant mounted even when the pointer scrolls it out
 * of view. There is no extra focus stop and no duplicate option ID. */
export function commandRows(
  group: CommandGroupLayout,
  viewport: { top: number; height: number },
  active: number,
  windowed: boolean,
  rowHeight = COMMAND_ROW_HEIGHT,
): number[] {
  const { offset, count, rowTop } = group;
  const cursor = active - offset;
  const inGroup = cursor >= 0 && cursor < count;
  const below = viewport.top >= rowTop + count * rowHeight;
  const above = viewport.top + viewport.height <= rowTop;
  if (windowed && (above || below)) return inGroup ? [cursor] : [];
  const from = Math.max(0, viewport.top - rowTop);
  const { start, end } = windowed ? visibleRange({
    itemCount: count,
    itemHeight: rowHeight,
    scrollTop: from,
    viewportSize: Math.max(0, viewport.height - Math.max(0, rowTop - viewport.top)),
    overscan: 6,
  }) : { start: 0, end: count };
  const rows = Array.from({ length: end - start }, (_, n) => start + n);
  if (inGroup && cursor < start) rows.unshift(cursor);
  if (inGroup && cursor >= end) rows.push(cursor);
  return rows;
}

/** Place the entire row between the sticky section label and the bottom
 * of the scrollport. A fixed-height list alone misses the group headings. */
export function commandScrollTop(
  groups: readonly CommandGroupLayout[],
  active: number,
  scrollTop: number,
  viewportSize: number,
  rowHeight = COMMAND_ROW_HEIGHT,
) {
  const group = groups.find(g => g.offset <= active && active < g.offset + g.count);
  if (!group || viewportSize <= 0) return scrollTop;
  const top = group.rowTop + (active - group.offset) * rowHeight;
  const bottom = top + rowHeight + COMMAND_LIST_PADDING;
  if (top < scrollTop + COMMAND_HEADING_HEIGHT + COMMAND_LIST_PADDING) {
    return Math.max(0, top - COMMAND_HEADING_HEIGHT - COMMAND_LIST_PADDING);
  }
  if (bottom > scrollTop + viewportSize) return bottom - viewportSize;
  return scrollTop;
}
