"use client";

import { DiscussionCount, RowMenuTrigger } from "./row-discussions";

import { WindowedCards } from "./windowed-rows";
import { useSlotMove } from "./use-pointer-move";

import { useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ChevronRight, GripVertical, Plus } from "lucide-react";
import { PageGlyph } from "@/components/page-glyph";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";
import { useFlipList } from "@/lib/layout-shift";
import { moveToSlot } from "@/lib/view-order";
import type { ListDensity } from "@/lib/view-presets";
import { optionSurface, type DBProperty, type DBRow } from "./database-types";
import { rowIdsKey, rowMotionClass, rowMotionStyle } from "./group-motion";
import { CardField } from "./card-field";
import {
  skeletonCount, listIndentGuides, collapsedListIds, outlineItems, nextOutlineLevel,
  useScrollAnchor, listRowHeight, orderRows, useRowPresence,
} from "./view-renderers-helpers";

export * from "./view-renderers-helpers";
export { TableView } from "./table-view";

export function ListView({
  locale, workspaceSlug, properties, rows, valueFor, computedFor, colorOf, hidden, editable,
  density = "compact", hideIcon, wrap, rowOrder, onReorderRows, levels, onLevelChange,
  preserveScroll = false, loading = false, onAddRow,
}: {
  workspaceSlug: string;
  properties: DBProperty[];
  rows: DBRow[];
  valueFor: (row: DBRow, propertyId: string) => unknown;
  computedFor?: (row: DBRow, property: DBProperty) => string | undefined;
  colorOf?: (row: DBRow) => string | null;
  hidden?: Record<string, boolean>;
  editable: boolean;
  locale: string;
  density?: ListDensity;
  hideIcon?: boolean;
  wrap?: boolean;
  rowOrder?: Record<string, number>;
  onReorderRows?: (orderedIds: string[]) => void;
  levels?: Record<string, number>;
  onLevelChange?: (rowId: string, level: number) => void;
  preserveScroll?: boolean;
  loading?: boolean;
  onAddRow?: () => void;
}) {
  const zh = locale.startsWith("zh");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const ordered = orderRows(rows, rowOrder);
  const outline = outlineItems(ordered, levels);
  const depths = new Map(outline.map(item => [item.id, item.level]));
  const parents = new Set(outline.filter((item, index) => (outline[index + 1]?.level ?? 0) > item.level).map(item => item.id));
  const folded = collapsedListIds(outline, collapsed);
  const primary = properties.find(p => p.config?.primary) ?? properties[0];
  const fields = properties.filter(p => p.id !== primary?.id && !hidden?.[p.id]);
  const list = useRef<HTMLUListElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const visible = ordered.filter(row => !folded.has(row.id));
  useScrollAnchor(list, preserveScroll, visible.map(row => ({ id: row.id, height: listRowHeight(density) })));
  const motion = useRowPresence(visible, row => row.id);
  const ids = visible.map(row => row.id);
  useFlipList(list, [rowIdsKey(motion.rows.map(row => row.id)), density, wrap]);
  const rank = new Map(ids.map((id, i) => [id, i]));
  const canMove = editable && onReorderRows && !parents.size && ids.length > 1;
  const move = (id: string, to?: string) => {
    if (!canMove || !to) return;
    const order = moveToSlot(ids, id, to);
    if (order === ids) return;
    onReorderRows?.(order);
    const pos = order.indexOf(id) + 1;
    setAnnouncement(zh ? `已移至第 ${pos} 项，共 ${ids.length} 项` : `Moved to ${pos} of ${ids.length}`);
  };
  const keyboard = (event: KeyboardEvent, id: string) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || !canMove || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    move(id, ids[(rank.get(id) ?? -1) + (event.key === "ArrowUp" ? -1 : 1)]);
  };
  const { drag, over, grab } = useSlotMove(list, ".db-list-row", ids, move);
  if (loading) return (
    <ul data-testid="list-skeleton" className="db-list" aria-busy="true">
      {Array.from({ length: skeletonCount("list") }, (_, index) => (
        <li key={index} className="flex items-center gap-3 px-2 py-2">
          <span className="notion-skeleton h-4 w-4 rounded-sm" />
          <span className="notion-skeleton h-3 w-1/3 rounded-sm" />
          <span className="notion-skeleton ms-auto h-3 w-16 rounded-sm" />
        </li>
      ))}
    </ul>
  );
  return (
    <div className="db-list" data-density={density} data-wrap={wrap || undefined}
      data-testid={rows.length ? undefined : "list-empty"}>
      <ul ref={list}>
        <WindowedCards kind="list" rows={motion.rows} moving={drag}
          estimate={density === "comfortable" ? 48 : 35} render={row => {
          const depth = depths.get(row.id) ?? 0;
          const isCollapsed = collapsed[row.id] === true;
          const state = motion.stateOf(row.id);
          const color = colorOf?.(row);
          const title = row.title || t(locale, "untitled");
          const moving = canMove && rank.has(row.id);
          return (
            <li key={row.id} data-row-card={row.id} data-flip-id={row.id} data-motion={state} data-drag={drag === row.id || undefined}
              data-drop={drag && over === row.id && drag !== row.id
                ? (rank.get(drag)! < rank.get(row.id)! ? "after" : "before") : undefined}
              className={cn("db-list-row", rowMotionClass(state))}
              style={{
                ...(depth > 0 ? { paddingInlineStart: depth * 16 } : {}),
                ...(color ? { backgroundColor: optionSurface(color) } : {}),
                ...rowMotionStyle(state),
              }}>
              {listIndentGuides(depth).map(offset => (
                <span key={offset} aria-hidden data-testid={`list-guide-${row.id}-${offset}`}
                  className="pointer-events-none absolute inset-y-0 w-px bg-border" style={{ insetInlineStart: offset }} />
              ))}
              {moving && (
                <button type="button" className="db-list-grip focus-ring"
                  title={zh ? "拖动排序 · ⌥↑↓" : "Drag to move · ⌥↑↓"}
                  aria-label={`${zh ? "移动" : "Move"} ${title}`}
                  onKeyDown={event => keyboard(event, row.id)}
                  onPointerDown={event => grab(event, row.id)}><GripVertical size={16} /></button>
              )}
              {!!parents.size && (parents.has(row.id) ? (
                <button type="button" className="db-tool focus-ring" aria-expanded={!isCollapsed}
                  aria-label={t(locale, isCollapsed ? "toggleExpand" : "toggleCollapse")}
                  onClick={() => setCollapsed(prev => ({ ...prev, [row.id]: !prev[row.id] }))}>
                  <ChevronRight className={cn("u-transform", !isCollapsed && "rotate-90")} />
                </button>
              ) : <span className="w-[29px] shrink-0" />)}
              <Link prefetch={false} href={`/w/${workspaceSlug}/${row.id}`} className="db-list-link focus-ring" draggable={false}
                tabIndex={state === "leave" ? -1 : undefined} onKeyDown={event => keyboard(event, row.id)}>
                {!hideIcon && <span aria-hidden className="db-list-icon"><PageGlyph icon={row.icon} /></span>}
                <span className="db-list-name">{title}</span>
                <dl className="db-list-values">
                  {fields.map(p => <CardField key={p.id} property={p} value={valueFor(row, p.id)}
                    computed={computedFor?.(row, p)} />)}
                </dl>
              </Link>
              <DiscussionCount row={row} locale={locale}/>
              <RowMenuTrigger row={row} locale={locale}/>
              {editable && onLevelChange && (["out", "in"] as const).map(direction => {
                const out = direction === "out";
                return (
                  <button type="button" className="db-tool focus-ring" key={direction}
                    aria-label={`${t(locale, out ? "outdentWord" : "indentWord")}: ${title}`}
                    disabled={out && !depth} onClick={() => onLevelChange(row.id, nextOutlineLevel(outline, row.id, direction))}>
                    {out ? <ArrowLeft /> : <ArrowRight />}
                  </button>
                );
              })}
            </li>
          );
        }} />
      </ul>
      {onAddRow ? (
        <button type="button" data-testid="list-add-row" className="db-list-new focus-ring" onClick={onAddRow}>
          <Plus size={17} strokeWidth={1.7} />{t(locale, "newPage")}
        </button>
      ) : !rows.length && <p className="p-2 text-sm text-muted">{t(locale, "dbNoRows")}</p>}
      <span className="sr-only" role="status">{announcement}</span>
    </div>
  );
}
