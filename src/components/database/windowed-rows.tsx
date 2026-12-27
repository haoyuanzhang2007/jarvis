"use client";

import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import type { DBRow } from "./database-types";
import {
  firstRow,
  rowOffsets,
  rowParts,
  advanceTableWindow,
  tableWindow,
  tallRowThreshold,
  windowThreshold,
  type WindowBounds,
} from "./table-window";

type Slot = { key: string; row: DBRow };
type RenderRow = (slot: Slot) => ReactNode;

const VisibleRow = memo(function VisibleRow({
  slot,
  render,
}: {
  slot: Slot;
  render: RenderRow;
}) {
  return render(slot);
});

type Props = {
  slots: readonly Slot[];
  render: RenderRow;
  columns: number;
  estimate: number;
  keep?: string | null;
  moving?: string;
};

type Frame = WindowBounds & { retained: number[] };
const same = (a: Frame, b: Frame) =>
  a.start === b.start &&
  a.end === b.end &&
  a.retained.length === b.retained.length &&
  a.retained.every((item, i) => b.retained[i] === item);

function bounds(el: HTMLElement) {
  const origin = el.getBoundingClientRect().top;
  let top = 0,
    bottom = window.innerHeight;
  for (
    let ancestor = el.parentElement;
    ancestor && ancestor !== document.body;
    ancestor = ancestor.parentElement
  ) {
    if (
      ancestor.scrollHeight <= ancestor.clientHeight + 1 ||
      !/auto|scroll|hidden|clip/.test(getComputedStyle(ancestor).overflowY)
    )
      continue;
    const rect = ancestor.getBoundingClientRect();
    top = Math.max(top, rect.top);
    bottom = Math.min(bottom, rect.bottom);
  }
  return { top: top - origin, bottom: Math.max(top, bottom) - origin };
}

/**
 * WebKit may clamp the scroll position to the temporarily shorter document
 * between the removal of an old spacer and insertion of the new window.
 * Reserve the last real grid height on its wrapper until layout finishes.
 * The grid itself must be free to shrink on filters and group collapse.
 */
export function useTableExtent(
  ref: RefObject<HTMLDivElement | null>,
  enabled: boolean,
) {
  useLayoutEffect(() => {
    const scroller = ref.current;
    const grid = scroller?.querySelector<HTMLTableElement>(":scope > .db-grid");
    if (!enabled || !scroller || !grid || typeof ResizeObserver === "undefined")
      return;
    let frame = 0;
    const initial = scroller.style.minHeight;
    let height = grid.offsetHeight;
    let applied = height;
    // Inherited custom properties force WebKit to recompute every mounted
    // cell's style on a row measurement. Only the scroller needs this bound.
    scroller.style.minHeight = height + "px";
    const observer = new ResizeObserver(([entry]) => {
      if (!entry || !grid.isConnected) return;
      const next = Math.round(
        entry.borderBoxSize?.[0]?.blockSize ?? grid.offsetHeight,
      );
      if (next === height) return;
      height = next;
      // The wrapper is observed by the layout above us. Defer mutations
      // outside resize delivery so a shrink cannot queue a resize loop.
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (applied === height) return;
          scroller.style.minHeight = height + "px";
          applied = height;
        });
    });
    observer.observe(grid, { box: "border-box" });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      scroller.style.minHeight = initial;
    };
  }, [ref, enabled]);
}

type CardKind = "board" | "list" | "gallery";
type Metrics = {
  key: string;
  heights: Map<string, number>;
  typical?: number;
};
const noMeasurements = new Map<string, number>();

// These layouts share viewport detection, measured heights, focus retention
// and printing. Keep their actual DOM separate so tables and lists keep
// valid children, and cards keep their drag targets.
function useWindowedParts(
  anchor: RefObject<HTMLElement | null>,
  {
    slots,
    estimate,
    keep,
    moving,
  }: Pick<Props, "slots" | "estimate" | "keep" | "moving">,
  kind?: CardKind,
  columns = 1,
  gap = 0,
) {
  const attribute = !kind
    ? "data-db-row"
    : kind === "board"
      ? "data-board-row"
      : "data-row-card";
  const tall = kind === "board" || kind === "gallery";
  const metricKey = [kind, columns, gap, estimate].join(":");
  const [frame, setFrame] = useState<Frame>({
    start: 0,
    end: tall ? 10 : 16,
    retained: [],
  });
  const [printing, setPrinting] = useState(false);
  const [metrics, setMetrics] = useState<Metrics>();
  const current = metrics?.key === metricKey ? metrics : undefined;
  const heights = current?.heights ?? noMeasurements;
  const typical = current?.typical;
  const positions = useMemo(
    () =>
      new Map(
        slots.map(({ row }, index) => [row.id, Math.floor(index / columns)]),
      ),
    [slots, columns],
  );
  // All cards in a CSS grid line stretch to its tallest member. Measure
  // one representative and insert spacers only between complete lines.
  const lines = useMemo(() => {
    const result: string[] = [];
    for (let i = 0; i < slots.length; i += columns)
      result.push(slots[i].row.id);
    return result;
  }, [slots, columns]);
  const offsets = useMemo(
    () => rowOffsets(lines, heights, typical ?? estimate),
    [lines, heights, estimate, typical],
  );

  // WebKit can clamp the page to the next tallest column between removing
  // cards and inserting the new spacers. Keep the column's full extent
  // throughout that commit. Recompute it only when row metrics change.
  const boardHeight = kind === "board" && !printing
    ? offsets[offsets.length - 1] - gap
    : 0;
  useLayoutEffect(() => {
    const column = anchor.current?.parentElement;
    if (!column || boardHeight <= 0) return;
    column.style.setProperty("--board-window-height", boardHeight + "px");
    return () => { column.style.removeProperty("--board-window-height"); };
  }, [anchor, boardHeight]);

  // A fixed scroll offset points to a different record when auto-fill
  // changes the number of columns. Remember the first line below the bar.
  const reading = useRef<{
    id: string;
    y: number;
    columns: number;
    atEnd: boolean;
    scroller: HTMLElement;
  } | null>(null);

  useLayoutEffect(() => {
    const mark = reading.current;
    const origin = anchor.current;
    if (!mark || !origin || mark.columns === columns || printing) return;
    const index = positions.get(mark.id);
    if (index === undefined || !mark.scroller.contains(origin)) {
      reading.current = null;
      return;
    }
    const { scroller } = mark;
    // Apply once with estimates and again after the browser measures the
    // new track height. The second pass also handles card previews.
    if (mark.atEnd) scroller.scrollTop = scroller.scrollHeight;
    else scroller.scrollTop += offsets[index] - mark.y - bounds(origin).top;
    if (typical) mark.columns = columns;
  }, [anchor, columns, offsets, positions, printing, typical]);

  const viewport = useRef({ top: 0, direction: 1 as 1 | -1, initial: true });
  const painted = useRef(frame);
  const warm = useRef(false);
  const sync = useCallback(
    (scroll = false, scroller?: HTMLElement) => {
      const start = anchor.current;
      const body = start?.parentElement;
      if (!start || !body || !body.isConnected) return;
      const { top, bottom } = bounds(start);
      if (
        kind === "gallery" &&
        scroller &&
        typical &&
        (!reading.current || reading.current.columns === columns)
      ) {
        // A resize can clamp scrollTop before ResizeObserver reports the
        // new grid. Ignore that event, otherwise it replaces our anchor.
        if (galleryTracks(body) === columns) {
          const line = firstRow(offsets, top + 64 + gap);
          const previous = reading.current?.id;
          reading.current =
            top > 0 && line < lines.length
              ? {
                  // Keep the same record through intermediate column counts
                  // while the user drags a window or panel edge.
                  id: previous && positions.get(previous) === line
                    ? previous : lines[line],
                  y: offsets[line] - top,
                  columns,
                  scroller,
                  atEnd:
                    scroller.scrollTop + scroller.clientHeight >=
                    scroller.scrollHeight - 1,
                }
              : null;
        }
      }
      const prev = painted.current;
      const state = viewport.current;
      if (top > 0 || (scroll && top > state.top + 2)) state.initial = false;
      if (Math.abs(top - state.top) > 2)
        state.direction = top > state.top ? 1 : -1;
      state.top = top;
      const plan = tall
        ? cardWindow(offsets, top, bottom, prev)
        : advanceTableWindow(
            offsets,
            top,
            bottom,
            prev,
            state.direction,
            state.initial,
          );
      warm.current = plan.more;
      if (plan.window === prev && !prev.retained.length) return;
      // A portal doesn't keep DOM focus on its trigger. Retain its source row
      // as well as the focused editor and the row under pointer capture.
      const retained = new Set<number>();
      const retain = (el: Element | null) => {
        const row = el?.closest<HTMLElement>("[" + attribute + "]");
        if (!row || row.parentElement !== body) return;
        const i = positions.get(row.getAttribute(attribute)!);
        if (i === undefined) return;
        retained.add(i);
        if (kind && row.contains(document.activeElement)) {
          retained.add(i - 1);
          retained.add(i + 1);
        }
      };
      retain(document.activeElement);
      body
        .querySelectorAll(
          '[data-state="open"],[data-disc-active],[data-row-menu],[aria-haspopup][aria-expanded="true"]',
        )
        .forEach(retain);
      const next = { ...plan.window, retained: [...retained] };
      if (same(prev, next)) return;
      if (scroll && plan.exposed) flushSync(() => setFrame(next));
      else setFrame(next);
    },
    [
      anchor,
      offsets,
      positions,
      attribute,
      kind,
      tall,
      typical,
      columns,
      gap,
      lines,
    ],
  );

  useLayoutEffect(() => {
    painted.current = frame;
    if (!warm.current || printing) return;
    const request = requestAnimationFrame(() => sync());
    return () => cancelAnimationFrame(request);
  }, [frame, sync, printing]);

  useLayoutEffect(() => {
    const afterScroll = (event: Event) => {
      const element = event.target;
      if (element instanceof Element && !element.contains(anchor.current))
        return;
      // Scroll events already arrive at display cadence. Waiting for the
      // following frame leaves a visible gap on a large trackpad gesture.
      sync(true, element instanceof HTMLElement ? element : undefined);
    };
    const beforePrint = () => flushSync(() => setPrinting(true));
    const afterPrint = () => setPrinting(false);
    document.addEventListener("scroll", afterScroll, {
      passive: true,
      capture: true,
    });
    window.addEventListener("resize", afterScroll);
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    sync();
    return () => {
      document.removeEventListener("scroll", afterScroll, true);
      window.removeEventListener("resize", afterScroll);
      window.removeEventListener("beforeprint", beforePrint);
      window.removeEventListener("afterprint", afterPrint);
    };
  }, [anchor, sync]);

  const measuring = useRef<{
    observer: ResizeObserver;
    rows: Set<Element>;
  } | null>(null);
  // A wrapped cell, a resized column or a density change can change height
  // without a scroll event. Use the border box, just like table layout.
  useLayoutEffect(() => {
    const body = anchor.current?.parentElement;
    if (!body || typeof ResizeObserver === "undefined" || printing) return;
    const observer = new ResizeObserver((entries) => {
      const changed: [string, number][] = [];
      for (const entry of entries) {
        const row = entry.target as HTMLElement;
        const id = row.getAttribute(attribute);
        if (!id || !row.isConnected) continue;
        // Collapsed table borders give the first and last mounted row a
        // half-pixel discrepancy. Don't compound that at each window edge.
        const size = Math.round(
          entry.borderBoxSize?.[0]?.blockSize || row.offsetHeight,
        );
        if (
          size > 0 &&
          (heights.get(id) ?? (tall ? typical : estimate)) !== size + gap
        )
          changed.push([id, size + gap]);
      }
      if (changed.length) {
        let baseline = typical;
        if (tall && !baseline) {
          // Use a typical card for unseen slots. Avoid changing the whole
          // column's estimated height after every small scroll.
          const sample = changed
            .map(([, height]) => height)
            .sort((a, b) => a - b);
          baseline = sample[Math.floor(sample.length / 2)];
        }
        const next = new Map(heights);
        for (const [id, height] of changed) {
          if (height === (baseline ?? estimate)) next.delete(id);
          else next.set(id, height);
        }
        if (next.size > positions.size * 2)
          for (const id of next.keys()) if (!positions.has(id)) next.delete(id);
        setMetrics({ key: metricKey, heights: next, typical: baseline });
      }
      if (entries.some((entry) => entry.target === body)) sync();
    });
    observer.observe(body);
    measuring.current = { observer, rows: new Set() };
    return () => {
      observer.disconnect();
      measuring.current = null;
    };
  }, [
    heights,
    positions,
    estimate,
    sync,
    printing,
    anchor,
    attribute,
    typical,
    tall,
    gap,
    metricKey,
  ]);

  // Subscribe only to new elements. Reconnecting the entire observer on
  // every wheel tick would resample every visible cell and force a layout.
  useLayoutEffect(() => {
    const body = anchor.current?.parentElement;
    const measurement = measuring.current;
    if (!body || !measurement) return;
    const { observer, rows } = measurement;
    function representative(row: Element) {
      if (columns === 1) return true;
      const id = row.getAttribute(attribute);
      const line = id && positions.get(id);
      return typeof line === "number" && lines[line] === id;
    }
    for (const row of rows)
      if (row.parentElement !== body || !representative(row)) {
        observer.unobserve(row);
        rows.delete(row);
      }
    for (const row of body.children) {
      if (!row.hasAttribute(attribute) || rows.has(row) || !representative(row))
        continue;
      rows.add(row);
      observer.observe(row);
    }
  });

  const always = [...frame.retained];
  // Keep the first/last tab stops reachable from the adjacent column.
  if (kind) always.push(0, lines.length - 1);
  if (keep) always.push(positions.get(keep) ?? -1);
  if (moving) always.push(positions.get(moving) ?? -1);
  return rowParts(
    offsets,
    printing ? { start: 0, end: lines.length } : frame,
    always,
  );
}

/** Only the body window subscribes to scrolling. Header, filter, sort and
 * footer work stay outside it. Spacer rows preserve the table's native
 * layout, column widths and the document's vertical scroll container. */
export function WindowedRows({
  slots,
  render,
  columns,
  estimate,
  keep,
  moving,
}: Props) {
  const anchor = useRef<HTMLTableRowElement>(null);
  const parts = useWindowedParts(anchor, { slots, estimate, keep, moving });
  return (
    <>
      <tr aria-hidden ref={anchor} data-table-origin>
        <td colSpan={columns} style={{ padding: 0, height: 0, border: 0 }} />
      </tr>
      {parts.map((part) => {
        if (part.type === "gap")
          return (
            <tr key={part.key} data-table-gap aria-hidden>
              <td
                colSpan={columns}
                style={{ height: part.height, padding: 0, border: 0 }}
              />
            </tr>
          );
        const slot = slots[part.index];
        return (
          <VisibleRow key={"row:" + slot.key} slot={slot} render={render} />
        );
      })}
    </>
  );
}

// Cards are several times taller than table rows. The symmetric buffer
// already spans more than a screen in both directions.
function cardWindow(
  offsets: number[],
  top: number,
  bottom: number,
  prev: WindowBounds,
) {
  const window = tableWindow(offsets, top, bottom, prev, tallRowThreshold);
  const exposed = top < offsets[prev.start] || bottom > offsets[prev.end];
  return { window, exposed, more: false };
}

type RenderCard = (row: DBRow, index: number) => ReactNode;

const VisibleCard = memo(function VisibleCard({
  row,
  index,
  render,
}: {
  row: DBRow;
  index: number;
  render: RenderCard;
}) {
  return render(row, index);
});

type CardProps = {
  rows: DBRow[];
  render: RenderCard;
  keep?: string | null;
  moving?: string;
  kind: CardKind;
  estimate: number;
};

export function WindowedCards(props: CardProps) {
  const threshold = props.kind === "list" ? windowThreshold : tallRowThreshold;
  if (props.rows.length <= threshold) return props.rows.map(props.render);
  return <CardWindow {...props} />;
}

function galleryTracks(body: HTMLElement) {
  return getComputedStyle(body).gridTemplateColumns.split(" ").length;
}

function CardWindow({ rows, render, keep, moving, kind, estimate }: CardProps) {
  const anchor = useRef<HTMLElement | null>(null);
  const attach = useCallback((el: HTMLElement | null) => {
    anchor.current = el;
  }, []);
  const slots = useMemo(
    () => rows.map((row) => ({ key: row.id, row })),
    [rows],
  );
  const [grid, setGrid] = useState({ columns: 1, gap: 0 });
  // Read the browser's actual auto-fill tracks. Sidebar resizing, zoom,
  // card-size changes and embedded database widths can all change them.
  useLayoutEffect(() => {
    const body = anchor.current?.parentElement;
    if (kind === "list" || !body) return;
    function measure() {
      if (!body?.isConnected || !body.clientWidth) return;
      const css = getComputedStyle(body);
      const columns = kind === "gallery" ? galleryTracks(body) : 1;
      const gap = parseFloat(css.rowGap) || 0;
      setGrid((last) =>
        last.columns === columns && last.gap === gap ? last : { columns, gap },
      );
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [kind, estimate]);
  const { columns, gap } = grid;
  const parts = useWindowedParts(
    anchor,
    { slots, estimate: estimate + gap, keep, moving },
    kind,
    columns,
    gap,
  );
  const Spacer = kind === "list" ? "li" : "div";
  const items: ReactNode[] = [];
  for (const part of parts) {
    if (part.type === "gap") {
      items.push(
        <Spacer
          aria-hidden
          key={part.key}
          data-board-gap={kind === "board" ? "" : undefined}
          data-card-gap={kind}
          style={{
            height: Math.max(0, part.height - gap),
            gridColumn: "1 / -1",
          }}
        />,
      );
      continue;
    }
    const end = Math.min(rows.length, (part.index + 1) * columns);
    for (let i = part.index * columns; i < end; i++) {
      const row = rows[i];
      items.push(
        <VisibleCard key={row.id} row={row} index={i} render={render} />,
      );
    }
  }
  return (
    <>
      <Spacer
        aria-hidden
        ref={attach}
        style={{ position: "absolute", top: 0 }}
      />
      {items}
    </>
  );
}
