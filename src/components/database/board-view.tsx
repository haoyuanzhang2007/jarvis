/**
 * Board layout for the database surface.
 *
 * Extracted from ./view-renderers; the public import path stays stable through
 * that module's re-export. Grouping, swimlanes, WIP limits and board-specific
 * aggregation live here; shared ordering/motion helpers stay in
 * ./view-renderers-helpers.
 */
"use client";

import { useEffect, useOptimistic, useRef, useState, useTransition, type PointerEvent, type KeyboardEvent } from "react";
import { Inbox, Plus, Eye, ChevronRight } from "lucide-react";
import { t } from "@/lib/i18n";
import { DUR } from "@/lib/design-tokens";
import type { ViewConfig } from "@/lib/database-query";
import { groupRowsByProperty } from "@/lib/board-groups";
import { checkWip, type WipLimits } from "@/lib/kanban-wip";
import { moveToSlot, replaceVisibleOrder } from "@/lib/view-order";
import { changeAxis, placeCard, previewDrop, type BoardDrop } from "@/lib/board-move";
import { boardColumns, boardGroupProperty, type BoardColumn } from "./board-groups";
import { BoardCard, type BoardPresentation } from "./board-card";
import { WindowedCards } from "./windowed-rows";
import { usePointerMove } from "./use-pointer-move";
import { BoardHeading, ColumnLabel, columnColor } from "./board-heading";
import {
  AGGREGATION_FUNCTIONS,
  aggregateGroups,
  type AggregateOptions,
  type AggregationFn,
  type GroupAggregationSpec,
} from "@/lib/aggregations";
import type { DBProperty, DBRow } from "@/components/database/database-types";
import { useFlipList } from "@/lib/layout-shift";
import { rowIdsKey } from "./group-motion";

import { skeletonCount, useRowPresence } from "./view-renderers-helpers";
export * from "./view-renderers-helpers";

export { TableView } from "./table-view";

export { ListView } from "./list-view";

type Slot = { column: string; lane: string | null };
type Drag = Slot & { rowId: string };
type Gap = Slot & { index: number };

/**
 * Functions a grouped view reports per group, in display order. `sum`/`average`
 * only mean something for numeric cells and fall back to the lib's "—" sentinel
 * when a group holds none; `countValues` counts non-empty cells (rollup's
 * "count" semantics) so it differs from the plain row count beside the header.
 */
const GROUP_SUMMARY_FNS: readonly AggregationFn[] = ["sum", "average", "countValues"];

/** One formatted aggregation in a group's summary line. */
type GroupSummaryEntry = { fn: AggregationFn; label: string; display: string };

/** Map a NUMBER column's stored format/currency onto the aggregator's options. */
function aggregateOptionsFor(property: DBProperty): AggregateOptions | undefined {
  const format = property.config?.format;
  if (format === "percent") return { showAs: "percent" };
  if (format === "currency") {
    const currency = property.config?.currency;
    return currency ? { showAs: "currency", currency } : { showAs: "currency" };
  }
  return undefined;
}

/**
 * Summarize one group's rows through the shared `aggregateGroups` helper so a
 * board column agrees with the footer/chart maths instead of re-implementing
 * any of it. `property` is the metric column; an empty or non-numeric group
 * reports the aggregator's "—" display rather than a fabricated zero.
 */
function summarizeGroup(
  rows: readonly DBRow[],
  property: DBProperty,
  valueFor: (row: DBRow, propertyId: string) => unknown,
  requested?: string,
): GroupSummaryEntry[] {
  const options = aggregateOptionsFor(property);
  const specs: Record<string, GroupAggregationSpec<DBRow>> = {};
  const selected = AGGREGATION_FUNCTIONS.find(f => f.id === requested);
  const functions = selected ? [selected.id] : GROUP_SUMMARY_FNS;
  for (const fn of functions) {
    specs[fn] = {
      fn,
      value: (row) => valueFor(row, property.id),
      ...(options ? { options } : {}),
    };
  }
  const [aggregated] = aggregateGroups(
    [{ key: property.id, label: property.name, rows: [...rows] }],
    specs,
  );
  if (!aggregated) return [];
  return functions.map((fn) => ({
    fn,
    label: AGGREGATION_FUNCTIONS.find((entry) => entry.id === fn)?.label ?? fn,
    display: aggregated.aggregates[fn]?.display ?? "—",
  }));
}

export function BoardView({
  locale,
  workspaceSlug,
  workspaceId,
  properties,
  rows: initial,
  colorOf,
  groupBy,
  primary,
  valueFor,
  setValue,
  computedFor,
  peopleOptions,
  editable,
  visibleGroups: visibleGroupsProp,
  laneBy,
  wipLimits,
  aggregationPropertyId,
  loading = false,
  onAddRow,
  onAddToColumn,
  creating, config = {}, onChange, onMove, manual = false, hidden, relationOptionsFor, canEditField,
}: {
  config?: ViewConfig;
  hidden?: Record<string, boolean>;
  manual?: boolean;
  relationOptionsFor?: BoardPresentation["relationOptionsFor"];
  canEditField?: BoardPresentation["canEditField"];
  onChange?: (patch: Partial<ViewConfig>) => void;
  onMove?: (move: BoardDrop) => Promise<boolean>;
  locale: string;
  workspaceSlug: string;
  workspaceId: string;
  properties: DBProperty[];
  rows: DBRow[];
  colorOf: (row: DBRow) => string | null;
  groupBy: string | null;
  primary: DBProperty | null;
  valueFor: (row: DBRow, propertyId: string) => unknown;
  setValue: (rowId: string, propertyId: string, value: unknown) => void;
  computedFor?: (row: DBRow, property: DBProperty) => string | undefined;
  peopleOptions?: { id: string; name: string }[];
  editable: boolean;
  /**
   * Column whose cells feed each board column's group summary (Sum / Average /
   * Count). Defaults to the first NUMBER column; a board without one — or with
   * the prop pointing at an unknown id — renders its columns exactly as before.
   */
  aggregationPropertyId?: string | null;
  /** Per-column visibility: a column key mapped to `false` is hidden. */
  visibleGroups?: Record<string, boolean>;
  /**
   * Optional swimlane grouping: a second property id slices the rows into
   * horizontal lanes while the board columns stay vertical. Unknown / equal to
   * `groupBy` falls back to the plain single-axis board.
   */
  laneBy?: string | null;
  /**
   * Optional per-column WIP limits (keyed by column key, i.e. option id or the
   * empty key). When supplied, every column header shows its graded count/limit
   * badge; unset (or a column without a valid limit) renders exactly as before.
   */
  wipLimits?: WipLimits;
  /** Render the loading skeleton (matching the final layout) instead of columns. */
  loading?: boolean;
  /** Empty-state primary action; absent renders the hint without a button. */
  onAddRow?: () => void;
  onAddToColumn?: (group: { propertyId: string; optionId: string | null }) => void;
  creating?: boolean;
}) {
  const zh = locale.startsWith("zh");
  const [rows, preview] = useOptimistic<DBRow[], BoardDrop>(initial, previewDrop);
  const [saving, startTransition] = useTransition();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<Gap | null>(null);
  const [columnDrag, setColumnDrag] = useState("");
  const [columnOver, setColumnOver] = useState("");
  const [folded, setFolded] = useState<string[]>([]);
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [focus, setFocus] = useState<Drag | null>(null);
  const pointer = usePointerMove();
  const boardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus || !boardRef.current) return;
    for (const node of boardRef.current.querySelectorAll<HTMLElement>(".db-board-column")) {
      if (node.dataset.column !== focus.column || node.dataset.lane !== (focus.lane ?? "")) continue;
      for (const link of node.querySelectorAll<HTMLAnchorElement>("a.db-board-title")) {
        if (link.pathname.endsWith("/" + focus.rowId)) link.focus();
      }
    }
  }, [focus]);
  const property = boardGroupProperty(properties, groupBy);
  const visibility = visibleGroupsProp ?? config.visibleGroups ?? {};
  // Track each source row once. A tag can be shown in several columns.
  const cardMotion = useRowPresence(rows, row => row.id);
  const all = property ? boardColumns(cardMotion.rows, property, locale, config.groupOrder) : [];
  const columns = all.filter(c => visibility[c.key] !== false &&
    (c.optionId !== null || c.rows.length || drag || visibility[c.key] === true) &&
    (!config.hideEmptyGroups || !rows.length || c.rows.length || drag));
  const hiddenColumns = all.filter(c => visibility[c.key] === false);
  const order = columns.filter(c => c.optionId !== null).map(c => c.key);
  const layout = columns.map(c => c.key + ":" + rowIdsKey(c.rows.map(row => row.id))).join("|");
  useFlipList(boardRef, [layout, config.cardSize]);
  const finish = () => {
    setDrag(null); setOver(null); setColumnDrag(""); setColumnOver("");
  };

  if (loading) {
    return (
      <div
        data-testid="board-skeleton"
        aria-busy="true"
        className="flex gap-4 overflow-x-auto pb-2"
      >
        {[0, 1, 2].map((column) => (
          <div key={column} className="w-64 shrink-0 space-y-2">
            <span className="notion-skeleton block h-4 w-24 rounded-sm" />
            {Array.from({ length: skeletonCount("boardCards") }).map((_, card) => (
              <div
                key={card}
                className="rounded-lg border border-border bg-bg p-3 shadow-1"
              >
                <span className="notion-skeleton block h-3 w-2/3 rounded-sm" />
                <span className="notion-skeleton mt-2 block h-3 w-1/2 rounded-sm" />
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }

  if (!property) {
    return (
      <div className="notion-empty rounded-lg border border-dashed border-border" data-testid="board-empty">
        <span className="notion-empty-icon" aria-hidden="true">
          <Inbox className="h-5 w-5" />
        </span>
        <p className="text-sm font-medium text-fg">{t(locale, "boardNeedsGroup")}</p>
      </div>
    );
  }

  const acceptsCards = ["SELECT", "MULTI_SELECT", "STATUS"].includes(property.type);
  if (!rows.length && (!acceptsCards || !all.length || (!onAddToColumn && onAddRow))) {
    return (
      <div className="notion-empty rounded-lg border border-dashed border-border" data-testid="board-empty">
        <span className="notion-empty-icon" aria-hidden="true">
          <Inbox className="h-5 w-5" />
        </span>
        <p className="text-sm font-medium text-fg">{t(locale, "dbNoRows")}</p>
        <p className="text-xs">{t(locale, "dbNoRowsHint")}</p>
        {onAddRow && (
          <button
            type="button"
            data-testid="board-add-row"
            onClick={onAddRow}
            aria-label={t(locale, "newRow")}
            className="focus-ring u-interactive mt-1 inline-flex items-center gap-1 rounded-control bg-action px-3 py-1 text-xs font-medium text-action-fg hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            {t(locale, "newRow")}
          </button>
        )}
      </div>
    );
  }

  const laneById = laneBy ?? config.laneBy;
  const axis = properties.find(p => p.id === laneById && p.id !== property.id &&
    ["SELECT", "STATUS", "MULTI_SELECT"].includes(p.type));
  const allLanes = axis ? groupRowsByProperty(cardMotion.rows, [axis], axis.id) : [];
  const lanes = allLanes.filter(l => l.rows.length || drag);
  const wipCheck = checkWip(all, wipLimits ?? {});
  const metric = properties.find(p => p.id === aggregationPropertyId) ??
    properties.find(p => p.type === "NUMBER" && p.id !== property.id && !p.config?.primary);
  const media = properties.filter(p => p.type === "FILES" || p.type === "URL");
  const panel: BoardPresentation = {
    workspaceSlug, workspaceId, config, editable, locale, canEditField,
    fields: properties.filter(p => p.id !== property.id && p.id !== primary?.id &&
      p.id !== axis?.id && !p.config?.primary && !hidden?.[p.id]),
    setValue, valueFor, computedFor, peopleOptions, relationOptionsFor, onChange,
    preview: media.find(p => p.id === config.previewPropertyId)?.id, automatic: media[0]?.id,
  };
  const canDrag = !!onMove && editable && !saving;
  const hide = (key: string, value: boolean) => {
    const next = { ...visibility };
    if (value) next[key] = false;
    else delete next[key];
    onChange?.({ visibleGroups: next });
  };
  const moveColumn = (from: string, to: string) => {
    const next = moveToSlot(order, from, to);
    if (next === order || !onChange) return;
    const groupOrder = replaceVisibleOrder(all.filter(c => c.optionId !== null).map(c => c.key), undefined, next);
    if (groupOrder) onChange({ groupOrder });
  };
  const moveCard = (from: Drag, destination: BoardColumn, lane: string | null, gap: number, keyboard = false) => {
    const row = rows.find(item => item.id === from.rowId);
    const source = all.find(col => col.key === from.column);
    if (!source || !row || row.locked || !canDrag || !onMove || destination.assign === undefined) return;
    const fields = [];
    if (source.key !== destination.key) {
      const change = changeAxis(property, valueFor(row, property.id), source.assign ?? null, destination.assign);
      if (change) fields.push(change);
    }
    if (axis && lane !== from.lane) {
      const change = changeAxis(axis, valueFor(row, axis.id), from.lane, lane);
      if (change) fields.push(change);
    }
    const placed = manual ? placeCard(rows.map(r => r.id), destination.rows.map(r => r.id), row.id, gap) : undefined;
    if (!fields.length && !placed) return;
    const change = { rowId: row.id, fields, placed };
    startTransition(async () => {
      preview(change);
      if (await onMove(change)) {
        setAnnounce(zh ? `已将「${row.title}」移动到${destination.label}` : `Moved ${row.title} to ${destination.label}`);
        setSettlingId(row.id);
        window.setTimeout(() => setSettlingId(current => current === row.id ? null : current), DUR.base);
        if (keyboard) setFocus({ rowId: row.id, column: destination.key, lane });
      }
    });
  };
  const keys = (event: KeyboardEvent, from: Drag, group: BoardColumn[], idx: number) => {
    if (!canDrag || !event.altKey || event.ctrlKey || event.metaKey || !event.key.startsWith("Arrow")) return;
    event.preventDefault();
    event.stopPropagation();
    const at = group.findIndex(col => col.key === from.column);
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const up = event.key === "ArrowUp";
      if (event.shiftKey && axis) {
        const lane = lanes[lanes.findIndex(l => l.optionId === from.lane) + (up ? -1 : 1)];
        if (!lane) return;
        const ids = new Set(lane.rows.map(r => r.id));
        const col = columns[at];
        const items = col.rows.filter(r => ids.has(r.id));
        moveCard(from, { ...col, rows: items }, lane.optionId, items.length, true);
      } else if (manual) {
        moveCard(from, group[at], from.lane, idx + (up ? -1 : 2), true);
      }
      return;
    }
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const target = group[at + ((event.key === "ArrowLeft") !== rtl ? -1 : 1)];
    if (target) moveCard(from, target, from.lane, target.rows.length, true);
  };
  const grabCard = (event: PointerEvent<HTMLElement>, from: Drag) => {
    if (!canDrag || !boardRef.current) return;
    pointer(event, {
      item: event.currentTarget, scope: boardRef.current, start: () => setDrag(from), finish,
      update: (target, point, commit) => {
        const el = target?.closest<HTMLElement>("[data-board-column]");
        const lane = el?.dataset.lane || null;
        const column = all.find(c => c.key === el?.dataset.boardColumn);
        if (!el || !column || column.assign === undefined) { setOver(null); return; }
        const members = axis ? new Set(allLanes.find(l => l.optionId === lane)?.rows.map(r => r.id)) : undefined;
        const items = members ? column.rows.filter(row => members.has(row.id)) : column.rows;
        let index = items.length;
        // Windowed columns include spacers and pinned cards. The DOM index
        // is not necessarily the card's position in the full column.
        const cards = el.querySelectorAll<HTMLElement>(".db-card-slot");
        for (let n = 0; n < cards.length; n++) {
          const r = cards[n].getBoundingClientRect();
          if (point.y < r.top + r.height / 2) { index = Number(cards[n].dataset.boardIndex); break; }
        }
        if (commit) moveCard(from, { ...column, rows: items }, lane, index);
        else setOver(prev => prev && prev.column === column.key && prev.lane === lane && prev.index === index
          ? prev : { column: column.key, lane, index });
      },
    });
  };
  const grabColumn = (event: PointerEvent<HTMLElement>, from: string) => {
    const item = event.currentTarget.closest<HTMLElement>(".db-board-column");
    if (!item || !boardRef.current) return;
    pointer(event, {
      item, scope: boardRef.current, start: () => setColumnDrag(from), finish,
      update: (target, _point, commit) => {
        const column = target?.closest<HTMLElement>(".db-board-column")?.dataset.column;
        const id = column && order.includes(column) ? column : "";
        if (commit && id) moveColumn(from, id);
        else setColumnOver(id);
      },
    });
  };
  const renderBoard = (groups: BoardColumn[], lane: string | null) => (
    <div className="db-board scrollbar-thin" data-card-size={config.cardSize ?? "medium"}
      data-wrap={config.gallery?.wrap || undefined} data-color={config.colorColumns !== false || undefined}
      >
      {groups.map(column => {
        const { key, assign } = column;
        const add = editable && onAddToColumn && assign !== undefined && !axis
          ? () => onAddToColumn({ propertyId: property.id, optionId: assign }) : undefined;
        const wip = wipCheck.columns.find(limit => limit.key === key);
        const summary = metric && (aggregationPropertyId || config.groupAggregation)
          ? summarizeGroup(column.rows, metric, valueFor, config.groupAggregation) : [];
        const target = over?.column === key && over.lane === lane ? over.index : -1;
        const renderCard = (row: DBRow, index: number) => {
          const from = { rowId: row.id, column: key, lane };
          const shared = axis || property.type === "MULTI_SELECT";
          return (
            <div key={row.id} className="db-card-slot" data-board-index={index}
              data-board-row={row.id} data-before={index === target || undefined}>
              <BoardCard row={row} panel={panel} color={colorOf(row)} motion={cardMotion.stateOf(row.id)}
                flipId={shared ? `${row.id}:${key}:${lane}` : row.id}
                draggable={canDrag} dragging={drag?.rowId === row.id} settling={settlingId === row.id}
                start={event => grabCard(event, from)} keys={event => keys(event, from, groups, index)}
              />
            </div>
          );
        };
        return (
          <div key={key} className="db-board-column" data-column={key} data-lane={lane ?? ""}
            data-column-drag={key === columnDrag || undefined}
            data-column-drop={columnDrag && columnOver === key && columnDrag !== key
              ? (order.indexOf(key) > order.indexOf(columnDrag) ? "after" : "before") : undefined}
            data-target={target >= 0 || undefined} style={columnColor(column, config.colorColumns !== false)}
            data-board-column={key}>
            <BoardHeading zh={zh} column={column} wip={wip} order={order}
              add={add} disableAdd={creating}
              hide={onChange ? () => hide(key, true) : undefined}
              move={onChange ? next => moveColumn(key, next) : undefined}
              drag={event => grabColumn(event, key)} />
            {summary.length > 0 && (
              <div data-testid={`board-aggregation-${key}`} className="db-board-summary">
                <span className="font-medium">{metric?.name}</span>
                {summary.map(entry => <span key={entry.fn}>{entry.label} {entry.display}</span>)}
              </div>
            )}
            <div className="db-board-content" data-trailing={target === column.rows.length || undefined}>
              <WindowedCards kind="board" rows={column.rows} render={renderCard} estimate={119}
                keep={focus && focus.column === key && focus.lane === lane ? focus.rowId : settlingId}
                moving={drag?.rowId} />
            </div>
            {add && <button type="button" className="db-board-add focus-ring" disabled={creating}
              aria-label={(zh ? "新建页面 · " : "New page in ") + column.label} onClick={add}>
              <Plus />{t(locale, "newPage")}
            </button>}
          </div>
        );
      })}
      {hiddenColumns.length > 0 && (
        <aside className="db-board-hidden">
          <p>{zh ? "已隐藏的分组" : "Hidden groups"}</p>
          {hiddenColumns.map(column => (
            <button type="button" key={column.key} disabled={!onChange && !canDrag}
              className="focus-ring" data-target={over?.column === column.key || undefined}
              aria-label={(zh ? "显示分组" : "Show group") + " " + column.label}
              onClick={() => hide(column.key, false)}
              data-board-column={column.key} data-lane={lane ?? ""}>
              <ColumnLabel column={column} />
              {column.rows.length}<Eye className="ms-auto" size={15} />
            </button>
          ))}
        </aside>
      )}
    </div>
  );

  return (
    <div ref={boardRef} className="db-boards" aria-busy={saving}>
      {axis && lanes.length ? lanes.map(lane => {
        const ids = new Set(lane.rows.map(row => row.id));
        const group = columns.map(column => ({ ...column, rows: column.rows.filter(row => ids.has(row.id)) }));
        const closed = folded.includes(lane.key);
        const name = axis.config?.options?.find(o => o.id === lane.optionId)?.name
          ?? (zh ? "无" + axis.name : "No " + axis.name.toLowerCase());
        return (
          <div key={lane.key} className="db-view-group" data-testid={`swimlane-${lane.key}`}>
            <div className="db-group-head">
              <button type="button" className="focus-ring" aria-expanded={!closed}
                onClick={() => setFolded(prev => closed ? prev.filter(k => k !== lane.key) : [...prev, lane.key])}>
                <ChevronRight size={16} />{name} <span className="text-muted">{ids.size}</span>
              </button>
            </div>
            <div className="db-group-fold" data-closed={closed || undefined} inert={closed}>
              <div>{renderBoard(group, lane.optionId)}</div>
            </div>
          </div>
        );
      }) : renderBoard(columns, null)}
      <span className="sr-only" role="status">{announce}</span>
    </div>
  );
}
