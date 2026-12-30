/**
 * Table layout for the database surface.
 *
 * Extracted from ./view-renderers; the public import path stays stable through
 * that module's re-export. Table-specific paste, selection, ordering and footer
 * behaviour lives here; shared row motion and height helpers live in
 * ./view-renderers-helpers.
 */
"use client";
import { shortcutText, useIsMac } from "@/lib/use-is-mac";

import { tableSlots, slotsByGroup } from "./table-slots";
import { windowThreshold } from "./table-window";
import { WindowedRows, useTableExtent } from "./windowed-rows";
import { OptionChip } from "./status-cell";
import { TextCell } from "./text-cell";

import { useSlotMove } from "./use-pointer-move";

import { Cell, PropertyHeader, autoFitColumnWidth } from "./view-parts";
import { ColumnHandle, useColumnDrag } from "./column-handle";
import { TABLE_ACTION_WIDTH, tableColumnLayout } from "./table-columns";
import type { PropertyPlacement } from "./new-property";
import { ColumnMenu } from "./column-menu";
import { calculationLabel } from "./column-actions";
import { toggleColumnVisibility, type ColumnLayout } from "@/lib/column-layout";
import { PageGlyph } from "@/components/page-glyph";
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DiscussionCount,recordComment } from "./row-discussions";
import { MessageSquare, ArrowDown, ArrowUp, PanelRightOpen, RectangleHorizontal, Expand, ChevronRight, ExternalLink, LayoutTemplate, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";
import { Z } from "@/lib/design-tokens";
import { formatCell, visibleColumns, type QueryProperty, type QueryRow, type ViewConfig } from "@/lib/database-query";
import { evaluateRowColors, type RowColorRule } from "@/lib/row-color-rules";
import { computeFooter, forGroup, type FooterColumnResult } from "@/lib/footer-calculations";
import { optionEdge, optionInk, optionSurface, type DBProperty, type DBRow, type HeaderConfig } from "@/components/database/database-types";
import { useFlipList } from "@/lib/layout-shift";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { groupChevronClass, rowIdsKey, rowMotionClass, rowMotionStyle } from "./group-motion";

import { canConfigureAutofill, hasAutofill } from "@/lib/property-autofill";
import dynamic from "next/dynamic";
import { AutofillMenu } from "./autofill-menu";
import type { AutofillPlan } from "@/lib/autofill-batch";
import { resolveTableRowHeight, tableRowHeight, tableRowCellClass, skeletonCount, moveTableRowIds, moveTableColumnIds, useScrollAnchor, orderRows, sortSpecsFor, sortRowsWith, tableFooterSpec, groupTableRows, useRowPresence, type TableFooterCalculation } from "./view-renderers-helpers";
import {CellComment,commentShortcut} from "./cell-comment";
export * from "./view-renderers-helpers";

const BasicAutofill=dynamic(()=>import("./basic-autofill").then(m=>m.BasicAutofill));

// Invisible row actions should not each mount an entire Radix tree during a
// scroll. The first activation mounts an open menu. Radix owns all following
// focus, keyboard and dismissal behavior for the lifetime of this row.
function RowActions({ label, title, children }: {
  label: string; title: string; children: (origin:()=>HTMLButtonElement|null) => ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const props = {
    type: "button" as const, "aria-label": label, title, className: "db-tool db-row-more focus-ring",
  };
  if (!mounted) return (
    <button {...props} aria-haspopup="menu" aria-expanded={false}
      onPointerDown={event => {
        if (event.button !== 0 || event.ctrlKey) return;
        event.preventDefault();
        setMounted(true);
      }}
      onClick={() => setMounted(true)}
      onKeyDown={event => {
        if (event.key !== " " && event.key !== "Enter" && event.key !== "ArrowDown") return;
        event.preventDefault();
        setMounted(true);
      }} />
  );
  return (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger asChild><button ref={trigger} {...props} /></DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children(()=>trigger.current)}</DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TableView({
  locale,
  workspaceSlug,
  workspaceId,
  databaseId,
  properties,
  rows,
  primary,
  editable,
  config,
  valueFor,
  setValue,
  setPrimary,
  removeRow,
  onSaveTemplate,
  computedFor,
  relationOptionsFor,
  peopleOptions,
  headerConfig,
  onRunButton,
  onConfigureButton,
  openMode = "side",
  onOpenPeek,
  onRunAi,
  fillBusy,
  onAutofill,
  colorOf,
  onEditFormula,
  onSetFormat,
  onEditOptions,
  editingProperty,
  setEditingProperty,
  onDeleteProperty,
  onRenameProperty,
  onDuplicateProperty,
  onReorderProperty,
  rowOrder,
  onReorderRows,
  onReorderColumns,
  onResizeColumn,
  onViewChange,
  onLayoutChange,
  layout,
  schemaLocked = false,
  virtualColumnId,
  preserveScroll = false,
  rowColorRules = [],
  footer,
  rowHeight,
  loading = false,
  onAddRow,
  onAddToGroup,
  onAddProperty,
  addingProperty,
  searchActive,
  searchingTail,
  selectedRowIds = [],
  onToggleRow,
  onToggleAllRows,
  orderRef,
  keepRow,
  previewedId,
  onClosePeek,
}: {
  orderRef?: {current: string[]};
  keepRow?: string | null;
  previewedId?: string | null;
  onClosePeek?: () => void;
  locale: string;
  workspaceSlug: string;
  workspaceId: string;
  databaseId?:string;
  properties: DBProperty[];
  rows: DBRow[];
  primary: DBProperty | null;
  editable: boolean;
  /** Per-view configuration: which columns show, whether the first is pinned. */
  config: ViewConfig;
  valueFor: (row: DBRow, propertyId: string) => unknown;
  setValue: (rowId: string, propertyId: string, value: unknown) => void;
  setPrimary: (row: DBRow, text: string) => void;
  removeRow: (rowId: string) => void;
  onSaveTemplate: (row: DBRow) => void;
  computedFor: (row: DBRow, property: DBProperty) => string | undefined;
  relationOptionsFor: (propertyId: string) => { id: string; title: string; icon: string | null }[];
  /** Workspace members offered by PEOPLE cells. */
  peopleOptions: { id: string; name: string }[];
  headerConfig: HeaderConfig;
  onRunButton: (row: DBRow, property: DBProperty) => void;
  onConfigureButton: (property: DBProperty) => void;
  openMode?: "side" | "center" | "page";
  onOpenPeek: (row: DBRow) => void;
  onRunAi: (row: DBRow, property: DBProperty) => void | Promise<void>;
  fillBusy?:boolean;
  onAutofill?:(plan:AutofillPlan)=>void;
  colorOf: (row: DBRow) => string | null;
  onEditFormula: (property: DBProperty) => void;
  onSetFormat: (property: DBProperty, format: string, currency?: string) => void;
  onEditOptions: (property: DBProperty) => void;
  editingProperty: string | null;
  setEditingProperty: (id: string | null) => void;
  onDeleteProperty: (propertyId: string) => void;
  onRenameProperty: (id: string, name: string) => void;
  onDuplicateProperty: (p: DBProperty) => void;
  onReorderProperty: (fromId: string, toId: string) => void;
  /** Manual row order (id → position); applied with the row-order engine. */
  rowOrder?: Record<string, number>;
  /** Persist a new row sequence (ids in display order); enables move up/down. */
  onReorderRows?: (orderedIds: string[]) => void;
  /**
   * Persist a new column sequence (ids in display order) after a header drag.
   * The new order is computed with `@/lib/table-ops`; absent falls back to
   * `onReorderProperty(fromId, toId)` so a drag behaves exactly as before.
   */
  onReorderColumns?: (orderedIds: string[]) => void;
  onResizeColumn?: (id: string, width: number) => void;
  onViewChange?: (patch: Partial<ViewConfig>) => void;
  onLayoutChange?: (layout: ColumnLayout) => void;
  layout?: ColumnLayout;
  schemaLocked?: boolean;
  virtualColumnId?: string;
  /** Preserve the scroll position while rows load/sort/filter (scroll anchor). */
  preserveScroll?: boolean;
  /** Conditional-formatting rules: row background/text via the colour engine. */
  rowColorRules?: RowColorRule[];
  /**
   * Per-column footer calculations (a visible column id → aggregation fn).
   * Absent renders the view's `aggregationPropertyId` column when one is set,
   * and no footer at all otherwise — so an unconfigured table is unchanged.
   */
  footer?: TableFooterCalculation[];
  /** Row-height mode (`short` / `medium` / `tall`); defaults to `medium`. */
  rowHeight?: string | null;
  /** Render the loading skeleton (matching the final layout) instead of rows. */
  loading?: boolean;
  /** Empty-state primary action; absent renders the hint without a button. */
  onAddRow?: () => void;
  onAddToGroup?: (group:{propertyId:string; optionId:string|null}|{propertyId:string;sourceRowId:string})=>void;
  onAddProperty?: (anchor: HTMLButtonElement, placement?: PropertyPlacement) => void;
  addingProperty?: boolean;
  searchActive?: boolean;
  searchingTail?: boolean;
  /** Row ids currently selected for the bulk bar (optional, table-only). */
  selectedRowIds?: readonly string[];
  /** Toggle one row's selection; absent renders no selection control. */
  onToggleRow?: (rowId: string, range?: string[]) => void;
  /** Toggle the whole visible selection; absent renders no select-all box. */
  onToggleAllRows?: (rowIds: string[]) => void;
}) {
  const OpenIcon = openMode === "side" ? PanelRightOpen : openMode === "center" ? RectangleHorizontal : Expand;
  const openLabel = openMode === "side" ? t(locale, "openSidePeek") : openMode === "page"
    ? t(locale, "openAsPage") : locale.startsWith("zh") ? "打开居中预览" : "Open center peek";
  const tableLayout = layout ?? tableColumnLayout(properties, config, primary?.id);
  const visible = new Set(visibleColumns(
    properties as unknown as QueryProperty[],
    config,
  ).map(property => property.id));
  const columns = properties.filter(property => visible.has(property.id) && !tableLayout.hidden[property.id]);
  const widths = tableLayout.widths;
  const columnWidths = columns.map(property => widths[property.id] ?? 170);
  const totalWidth = columnWidths.reduce((total, width) => total + width, TABLE_ACTION_WIDTH);
  const canManage = (id: string) => editable && !schemaLocked && id !== virtualColumnId;
  const resizeEnabled = columns.map(p => !!onResizeColumn && canManage(p.id));
  const dragDivider = useColumnDrag(columnWidths, totalWidth, resizeEnabled, next => {
    if (!onLayoutChange) {
      next.forEach((w, i) => { if (w !== columnWidths[i]) onResizeColumn?.(columns[i].id, w); });
      return;
    }
    const widths = { ...tableLayout.widths };
    next.forEach((width, i) => { if (resizeEnabled[i]) widths[columns[i].id] = width; });
    onLayoutChange({ ...tableLayout, widths });
  });
  const selected = new Set(selectedRowIds);
  const rangeStart = useRef<string | null>(null);
  const extendRange = useRef(false);
  const frozen = !!config.freezeFirstColumn;
  const rowMode = resolveTableRowHeight(rowHeight);
  const cellClass = tableRowCellClass(rowMode);
  // Sorting goes through the shared engine (`@/lib/sort-compare`) driven by the
  // view's saved sort keys; the manual row order, when set, still wins on top.
  const sortSpecs = sortSpecsFor(config.sorts, properties);
  const orderedRows = orderRows(
    sortRowsWith(rows, sortSpecs, properties, valueFor),
    rowOrder,
  );
  // A scrolled table re-measures when its rows load, sort or filter; the scroll
  // anchor re-pins the row under the viewport's top edge instead of a raw offset.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useScrollAnchor(
    scrollRef,
    preserveScroll,
    orderedRows.map((row) => ({ id: row.id, height: tableRowHeight(rowMode) })),
  );
  // The sticky header drops a shadow only once the body has scrolled under it.
  const appleKeys = useIsMac();
  const [scrolled, setScrolled] = useState(false);
  const [fillEditor,setFillEditor]=useState<DBProperty|null>(null);
  const pendingInsert = useRef<{ anchor: HTMLButtonElement; placement: PropertyPlacement } | null>(null);
  const [headerMenu, setHeaderMenu] = useState<string | null>(null);
  // Footer calculations run over the same ordered (filtered + sorted) rows the
  // body shows, so a footer total always agrees with the visible cells. The
  // persisted `footer` config is parsed by `@/lib/footer-calculations`; when the
  // view names a group-by column, the same spec is recomputed per group through
  // `forGroup`, so a grouped table reports each group's own totals.
  const footerSpec = tableFooterSpec(footer, config, properties);
  const footerResults = computeFooter(footerSpec, orderedRows, {
    valueFor,
    properties,
  });
  const footerByProperty = new Map(
    footerResults.map((result) => [result.propertyId, result] as const),
  );
  const groups = groupTableRows(orderedRows, properties, config.groupByPropertyId);
  const groupFooters = groups
    ? forGroup(groups, footerSpec, { valueFor, properties })
    : null;
  const globalIndexById = new Map(
    orderedRows.map((row, index) => [row.id, index] as const),
  );
  // Group reveal (spec §4 "Expand group reveals rows"): a heading folds its
  // rows shut. The collapse is a display-only, in-session toggle — it never
  // touches the view config, and expanding simply lets the rows fade back in.
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const {slots,visibleRows} = tableSlots(orderedRows, groups, collapsedGroups);
  // Opening a side peek must follow the full sort order, even though only a
  // small number of rows are mounted on screen.
  useLayoutEffect(() => {
    if (!orderRef) return;
    orderRef.current = visibleRows.map(row => row.id);
    return () => { orderRef.current = []; };
  }, [orderRef, visibleRows]);
  const groupedProperty = properties.find(p => p.id === config.groupByPropertyId);
  const toggle = (id:string) => {
    const extend=extendRange.current;
    extendRange.current=false;
    const ids = visibleRows.map(row => row.id);
    const start=rangeStart.current ? ids.indexOf(rangeStart.current) : -1, end=ids.indexOf(id);
    if(extend && start>=0 && end>=0 && selected.size) {
      onToggleRow?.(id, ids.slice(Math.min(start,end), Math.max(start,end)+1));
      return;
    }
    rangeStart.current=id;
    onToggleRow?.(id);
  };
  // Rows fade in/out by presence; the FLIP hook then slides the rows a change
  // displaces. Both key off the ordered ids, never the cell content.
  const rowMotion = useRowPresence(slots, slot => slot.key);
  useFlipList(scrollRef, [rowIdsKey(rowMotion.rows.map(slot => slot.key))]);
  const byGroup = slotsByGroup(rowMotion.rows);
  // HTML5 drag state for property reorder: the dragged column id and the
  // column currently under the pointer (highlighted as the drop target).
  const rowIds = orderedRows.map(row => row.id);
  const largeTable = orderedRows.length > windowThreshold;
  // The native picker is used only with coarse input. On a desktop, a
  // hidden select would create every option again in every scrolled row.
  // Observe once for the grid, including changes to the pointing device.
  const [nativeSelect, setNativeSelect] = useState(false);
  useLayoutEffect(() => {
    if (!window.matchMedia) return;
    const input = window.matchMedia("(hover: none) and (pointer: coarse)");
    const sync = () => setNativeSelect(input.matches);
    sync();
    input.addEventListener("change", sync);
    return () => input.removeEventListener("change", sync);
  }, []);
  useTableExtent(scrollRef, !loading && largeTable);
  const reorder = (from: string, to: string) => {
    if (!editable || !onReorderRows || !to || from === to) return;
    onReorderRows(moveTableRowIds(rowIds, rowIds.indexOf(from), rowIds.indexOf(to)));
  };
  const rowMove = useSlotMove(scrollRef, "tr[data-db-row]", rowIds, reorder);
  const { drag: draggingId, over: overId, grab: grabColumn } = useSlotMove(scrollRef,
    "th[data-db-column]", columns.filter(col => canManage(col.id) && col.id !== primary?.id).map(p => p.id),
    (from, to) => {
      const ids = columns.map(column => column.id);
      if (onReorderColumns) onReorderColumns(moveTableColumnIds(ids, ids.indexOf(from), ids.indexOf(to)));
      else onReorderProperty(from, to);
    });

  /** The cells of one footer row, for a per-column result lookup. */
  const renderFooterCells = (
    resultFor: (propertyId: string) => FooterColumnResult | undefined,
    testId: (name: string) => string,
  ) => (
    <>
      {columns.map((property, index) => {
        const result = resultFor(property.id);
        return (
          <td
            key={property.id}
            data-testid={testId(property.name)}
            className={cn(
              "sticky bottom-0 border-t border-border-strong bg-surface-2 px-3 py-1.5 tabular-nums text-muted",
              frozen && index === 0 && "left-0",
            )}
            style={{ zIndex: Z.sticky + (frozen && index === 0 ? 1 : 0) }}
          >
            {result && (
              <span className="flex flex-wrap items-center gap-x-1">
                <span className="font-medium">
                  {calculationLabel(locale, result.fn)}
                </span>
                <span>{result.display}</span>
              </span>
            )}
          </td>
        );
      })}
      <th
        className="sticky bottom-0 border-t border-border-strong bg-surface-2"
        style={{ zIndex: Z.sticky }}
      />
    </>
  );

  /** One body row: the same cells the table always rendered, parameterised so a
   * grouped and an ungrouped table share one implementation. */
  const renderRow = (row: DBRow, rowIndex: number, key: string) => {
    const rowStripe = (() => {
      const color = colorOf(row);
      return color ? `3px solid ${optionEdge(color)}` : undefined;
    })();
    // Conditional formatting from the view's colour rules: the engine
    // picks the first matching "row" rule and returns palette names.
    const resolved = evaluateRowColors(
      rowColorRules,
      row as unknown as QueryRow,
      properties as unknown as QueryProperty[],
    );
    const rowColors: { backgroundColor?: string; color?: string } = {};
    if (resolved.backgroundColor) {
      rowColors.backgroundColor = optionSurface(resolved.backgroundColor);
    }
    if (resolved.textColor) {
      rowColors.color = optionInk(resolved.textColor);
    }
    const motion = rowMotion.stateOf(key);
    const previewed = row.id === previewedId && !!onClosePeek;
    const buttonLabel = previewed ? (locale.startsWith("zh") ? "关闭侧边预览" : "Close side peek") : openLabel;
    return (
      <tr
        key={key}
        data-flip-id={key}
        data-db-row={row.id}
        data-previewed={previewed || undefined}
        aria-rowindex={!groups && orderedRows.length > windowThreshold ? rowIndex + 2 : undefined}
        data-selected={selected.has(row.id) || undefined}
        data-moving={rowMove.drag === row.id || undefined}
        data-drop={rowMove.over === row.id ? (rowIds.indexOf(rowMove.drag) < rowIndex ? "after" : "before") : undefined}
        data-motion={motion}
        style={{ ...rowColors, ...rowMotionStyle(motion) }}
        className={cn(
          "group u-colors border-b border-border last:border-0 hover:bg-surface-2/60",
          rowMotionClass(motion),
        )}
      >
        {columns.map((property, index) => {
          const isPrimary = property.id === primary?.id;
          const wrap = !!config.wrapColumnIds?.includes(property.id);
          return (
            <td data-db-resize={resizeEnabled[index] ? index : undefined} data-wrap={wrap || undefined} data-disc-row={row.id} data-disc-property={property.id} data-disc-owner={databaseId}
              onKeyDownCapture={property.id===virtualColumnId?undefined:commentShortcut}
              key={property.id}
              // The row colour stripe lives on the first cell so it
              // stays visible when that cell is pinned (sticky).
              style={index === 0 ? { borderLeft: rowStripe } : undefined}
              className={cn(
                cellClass,
                "align-top",
                frozen &&
                  index === 0 &&
                  "sticky left-0 bg-bg group-hover:bg-surface-2/60",
              )}
            >
              {index === 0 && (onToggleRow || onReorderRows) && (
                <div className="db-row-start"
                  onPointerDownCapture={e=>{extendRange.current=e.shiftKey;}}
                  onKeyDownCapture={e=>{extendRange.current=e.shiftKey;}}>
              {editable && onReorderRows && rowIds.length > 1 && (
                <button type="button" className="db-tool db-row-grip focus-ring"
                  title={locale.startsWith("zh") ? "拖动排序 · ⌥↑↓" : "Drag to move · ⌥↑↓"}
                  aria-label={(locale.startsWith("zh") ? "移动行 " : "Move row ") + row.title}
                  onPointerDown={event => rowMove.grab(event, row.id)}
                  onKeyDown={event => {
                    if (!event.altKey || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    reorder(row.id, rowIds[rowIndex + (event.key === "ArrowDown" ? 1 : -1)]);
                  }} />
              )}
                  {onToggleRow && (
                    <input type="checkbox"
                      aria-label={`${t(locale, "select")}: ${row.title}`}
                      checked={selected.has(row.id)}
                      data-state={selected.has(row.id) ? "checked" : "unchecked"}
                      onChange={() => toggle(row.id)}
                      className="db-row-check focus-ring m-0 size-4 shrink-0 cursor-pointer appearance-none rounded-sm border border-control bg-bg checked:border-action checked:bg-action"
                    />
                  )}
                </div>
              )}
              {isPrimary ? (
                <div className="db-primary-cell" data-commented={!!row.discussionCount || undefined}>
                  {!config.hidePageIcon && (row.icon || row.preview) && <PageGlyph icon={row.icon} />}
                  <TextCell primary wrap={wrap} key={row.title} text={row.title}
                    label={t(locale, "nameLabel")} placeholder={t(locale, "untitled")}
                    editable={editable && !row.locked} commit={text => setPrimary(row, text)}
                    open={() => onOpenPeek(row)} />
                  {!!row.discussionCount && <DiscussionCount row={row} locale={locale}/>}
                  <button type="button" className="db-open-row focus-ring"
                    title={buttonLabel} aria-label={buttonLabel + ": " + row.title}
                    onClick={() => previewed ? onClosePeek() : onOpenPeek(row)}>
                    <OpenIcon /> {t(locale, previewed ? "close" : "open")}
                  </button>
                </div>
              ) : (
                <Cell
                  nativeSelect={nativeSelect}
                  wrap={wrap}
                  locale={locale}
                  property={property}
                  value={valueFor(row, property.id)}
                  computed={computedFor(row, property)}
                  relationOptions={relationOptionsFor(property.id)}
                  peopleOptions={peopleOptions}
                  workspaceId={workspaceId}
                  onRunButton={
                    property.type === "BUTTON"
                      ? () => onRunButton(row, property)
                      : undefined
                  }
                  onRunAi={
                    hasAutofill(property)
                      ? () => onRunAi(row, property)
                      : undefined
                  }
                  editable={editable && !row.locked}
                  onChange={(v) => setValue(row.id, property.id, v)}
                  // Conditional formatting: the same rules that tint the
                  // row are offered to the cell so `"cell"`-target rules
                  // (which `evaluateRowColors` ignores) paint their cell;
                  // the full row + schema let a rule read other cells.
                  colorRules={rowColorRules}
                  row={row}
                  properties={properties}
                />
              )}
              {property.id!==virtualColumnId&&(editable||row.discussed?.includes(property.id))&&
                <CellComment locale={locale} name={property.name} open={row.discussed?.includes(property.id)}/>}
            </td>
          );
        })}
        <td className="db-row-end px-1 align-top">
          <div className="db-row-options">
            <div className="db-row-actions">
              <RowActions label={t(locale, "moreActions") + ": " + row.title} title={t(locale, "moreActions")}>
                {(origin) => <>
                  <DropdownMenuItem asChild>
                    <a href={"/w/" + workspaceSlug + "/" + row.id}>
                      <ExternalLink /> {t(locale, "openAsPage")}
                    </a>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onOpenPeek(row)}>
                    <OpenIcon /> {openLabel}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => recordComment(origin())}>
                    <MessageSquare /> {locale.startsWith("zh") ? "评论" : "Comment"}
                    <span className="ms-auto text-xs text-muted">{shortcutText("⇧⌘M", appleKeys)}</span>
                  </DropdownMenuItem>
                  {editable && onReorderRows && (
                    <>
                      <DropdownMenuSeparator />
                      {([-1, 1] as const).map(delta => (
                        <DropdownMenuItem key={delta} disabled={rowIndex + delta < 0 || rowIndex + delta >= orderedRows.length}
                          onSelect={() => onReorderRows(
                            moveTableRowIds(orderedRows.map(entry => entry.id), rowIndex, rowIndex + delta),
                          )}>
                          {delta < 0 ? <ArrowUp /> : <ArrowDown />}
                          {t(locale, delta < 0 ? "moveUp" : "moveDown")}
                        </DropdownMenuItem>
                      ))}
                    </>
                  )}
                  {editable && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => onSaveTemplate(row)}>
                        <LayoutTemplate /> {t(locale, "saveAsTemplate")}
                      </DropdownMenuItem>
                      <DropdownMenuItem className="text-danger" onSelect={() => removeRow(row.id)}>
                        <Trash2 /> {t(locale, "deleteRow")}
                      </DropdownMenuItem>
                    </>
                  )}
                </>}
              </RowActions>
            </div>
          </div>
        </td>
      </tr>
    );
  };

  const fitColumn = (property: DBProperty) => {
    const isPrimary = property.id === primary?.id;
    const labels = visibleRows.map(row => isPrimary ? row.title :
      computedFor(row, property) ?? formatCell(valueFor(row, property.id), property as QueryProperty));
    const padding = isPrimary ? (visibleRows.some(row => row.icon) ? 55 : 30)
      : ["STATUS", "SELECT", "MULTI_SELECT"].includes(property.type) ? 52 : 32;
    const context = document.createElement("canvas").getContext("2d");
    const table = scrollRef.current;
    if (!context || !table) return autoFitColumnWidth([property.name, ...labels], { paddingPx: padding });
    context.font = (isPrimary ? "510 " : "400 ") + "14px " + getComputedStyle(table).fontFamily;
    let width = context.measureText(property.name).width + 66;
    for (const label of labels) {
      for (const line of label.split("\n")) {
        width = Math.max(width, context.measureText(line).width + padding);
      }
    }
    return Math.ceil(width);
  };

  if (loading) {
    return (
      <div
        data-testid="table-skeleton"
        aria-busy="true"
        className="overflow-hidden rounded-lg border border-border"
      >
        <table className="w-full min-w-[680px] border-collapse text-sm">
          <thead>
            <tr className="bg-surface">
              {columns.map((property) => (
                <th key={property.id} className="border-b border-border px-3 py-2">
                  <span className="notion-skeleton block h-3 w-20 rounded-sm" />
                </th>
              ))}
              <th className="w-16 border-b border-border" />
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: skeletonCount("table") }).map((_, rowIndex) => (
              <tr key={rowIndex} className="border-b border-border last:border-0">
                {columns.map((property) => (
                  <td key={property.id} className={cn(cellClass, "align-top")}>
                    <span className="notion-skeleton block h-3 w-full max-w-32 rounded-sm" />
                  </td>
                ))}
                <td />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const renderSlots = (items: typeof rowMotion.rows) => {
    const render = ({row,key}: (typeof items)[number]) => renderRow(row,globalIndexById.get(row.id) ?? 0,key);
    if (items.length <= windowThreshold) return items.map(render);
    return <WindowedRows slots={items} render={render} columns={columns.length+1}
      estimate={rowMode === "medium" ? 36 : tableRowHeight(rowMode)} keep={keepRow} moving={rowMove.drag} />;
  };
  const windowed = !groups && largeTable;
  const rowCount = orderedRows.length + 1 + Number(!!onAddRow) + Number(footerByProperty.size > 0);

  return (
    <div
      ref={scrollRef}
      onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
      data-scrolled={scrolled ? "true" : "false"}
      data-row-controls={!!(onToggleRow || onReorderRows) || undefined}
      data-windowed={largeTable || undefined}
      data-selecting={!!selected.size || undefined}
      className="db-table scrollbar-thin overflow-x-auto"
    >
      {fillEditor&&<BasicAutofill databaseId={databaseId} property={fillEditor} locale={locale} onClose={()=>setFillEditor(null)}
        onOptions={()=>{setFillEditor(null);onEditOptions(fillEditor)}}/>}
      <table className="db-grid min-w-full table-fixed border-collapse text-sm" style={{ width: totalWidth }}
        onPointerDownCapture={dragDivider}
        aria-rowcount={windowed ? rowCount : undefined}>
        <colgroup>
          {columns.map((property, index) => <col key={property.id} style={{ width: columnWidths[index] }} />)}
          <col />
        </colgroup>
        <thead>
          <tr className="bg-surface text-left text-xs text-muted">
            {columns.map((property, index) => (
              <th
                key={property.id}
                data-db-column={property.id}
                data-testid={`property-header-${property.name}`}
                onClick={event => {
                  // Wait for a click, not pointerdown: the same label starts
                  // a column drag. Ignore events bubbled from the menu portal.
                  const target = event.target as Element;
                  if (!canManage(property.id) || !event.currentTarget.contains(target) ||
                      target.closest("button, input, [role=separator], .db-select-all")) return;
                  setHeaderMenu(property.id);
                }}
                data-moving={draggingId === property.id || undefined}
                data-drop={overId === property.id ?
                  (columns.findIndex(p => p.id === draggingId) < index ? "after" : "before") : undefined}
                onPointerDown={event => {
                  const target = event.target as Element;
                  if (!event.currentTarget.contains(target) || editingProperty === property.id ||
                      target.closest("button, input, [role=separator], .db-select-all") || event.currentTarget.closest("table")?.dataset.resizing) return;
                  grabColumn(event, property.id);
                }}
                className={cn(
                  "border-b border-border-strong px-3 py-2 font-medium",
                  "sticky top-0 u-colors",
                  frozen && index === 0 && "left-0",
                  "bg-surface",
                  scrolled && "shadow-1",
                  canManage(property.id) && property.id !== primary?.id && "cursor-grab active:cursor-grabbing",
                  overId === property.id &&
                    !!draggingId &&
                    draggingId !== property.id &&
                    "bg-surface-2",
                )}
                style={{ zIndex: Z.sticky + (frozen && index === 0 ? 1 : 0) }}
              >
                <PropertyHeader
                  locale={locale}
                  property={property}
                  editable={canManage(property.id)}
                  width={columnWidths[index]}
                  menuOpen={headerMenu === property.id}
                  onMenuOpen={open => setHeaderMenu(open ? property.id : null)}
                  afterMenuClose={event => {
                    const request = pendingInsert.current;
                    if (!request || request.placement.relativeTo !== property.id) return;
                    event.preventDefault();
                    pendingInsert.current = null;
                    if (request.anchor.isConnected) onAddProperty?.(request.anchor, request.placement);
                  }}
                  editing={editingProperty === property.id}
                  setEditing={setEditingProperty}
                  onDelete={onDeleteProperty}
                  onRename={onRenameProperty}
                  onDuplicate={onDuplicateProperty}
                  onEditFormula={onEditFormula}
                  onSetFormat={onSetFormat}
                  onEditOptions={onEditOptions}
                  menuAutofill={onAutofill && property.id!==primary?.id && headerMenu===property.id &&
                    <AutofillMenu property={property} locale={locale}
                      configure={canConfigureAutofill(property)?()=>setFillEditor(property):undefined} rows={visibleRows} busy={fillBusy}
                      primaryId={primary?.id} selected={selected} run={onAutofill}/>}
                  menuViewActions={onViewChange && <ColumnMenu
                    locale={locale} property={property} first={index === 0}
                    config={config} patch={onViewChange} primary={property.id === primary?.id}
                    insert={onAddProperty ? (side, autofill) => {
                      const cell = scrollRef.current?.querySelector<HTMLElement>('[data-db-column="' + CSS.escape(property.id) + '"]');
                      const anchor = cell?.querySelector<HTMLButtonElement>(".db-header-menu");
                      if (anchor) pendingInsert.current = { anchor, placement: { relativeTo: property.id, side, autofill } };
                    } : undefined}
                    close={() => setHeaderMenu(null)}
                    fit={onResizeColumn ? () => onResizeColumn(property.id, fitColumn(property)) : undefined}
                    hide={onLayoutChange && property.id !== primary?.id
                      ? () => onLayoutChange(toggleColumnVisibility(tableLayout, property.id)) : undefined}
                  />}
                  headerConfig={headerConfig}
                  onConfigureButton={onConfigureButton}
                />
                {onResizeColumn && canManage(property.id) && (
                  <ColumnHandle
                    label={property.name + " width"}
                    width={columnWidths[index]}
                    index={index}
                    fit={() => fitColumn(property)}
                    commit={width => onResizeColumn(property.id, width)}
                  />
                )}
              {index === 0 && onToggleRow && onToggleAllRows ? (
                <div className="db-select-all">
                <Checkbox
                  size="sm"
                  aria-label={t(locale, "selectAll")}
                  checked={
                    visibleRows.length > 0 &&
                    visibleRows.every((row) => selected.has(row.id))
                      ? true
                      : visibleRows.some((row) => selected.has(row.id))
                        ? "indeterminate"
                        : false
                  }
                  onCheckedChange={() =>
                    onToggleAllRows(visibleRows.map((row) => row.id))
                  }
                />
                </div>
              ) : null}
              </th>
            ))}
            <th
              className="sticky top-0 border-b border-border-strong bg-surface"
              style={{ zIndex: Z.sticky }}
            >
              <div className="db-row-options">
              {onAddProperty && (
                <button type="button" className="db-add-property focus-ring" onClick={event => onAddProperty(event.currentTarget)}
                  aria-expanded={!!addingProperty} aria-haspopup="dialog"
                  aria-label={t(locale, "newProperty")} title={t(locale, "newProperty")}>
                  <Plus className="size-4" />
                  {columns.length <= 2 && <span>{locale.startsWith("zh") ? "添加属性" : "Add property"}</span>}
                </button>
              )}
              </div>
            </th>
          </tr>
        </thead>
        {groups && groups.length > 0 ? (
          groups.map((group, groupIndex) => {
            const groupFooterByProperty = new Map(
              (groupFooters?.[groupIndex]?.footers ?? []).map(
                (result) => [result.propertyId, result] as const,
              ),
            );
            const collapsedGroup = collapsedGroups[group.key] === true;
            const groupCount = group.rows.length;
            const scalar = groupedProperty && !["STATUS","SELECT","MULTI_SELECT"].includes(groupedProperty.type);
            const label = group.optionId === null && groupedProperty
              ? (locale.startsWith("zh") ? "无" : "No ") + groupedProperty.name
              : group.label;
            return (
              <tbody key={group.key}>
                <tr className="db-table-group">
                  <td
                    colSpan={columns.length + 1}
                    data-testid={`table-group-${group.key}`}
                    className="px-3 py-1.5 font-medium"
                  >
                    <button
                      type="button"
                      aria-expanded={!collapsedGroup}
                      aria-label={(collapsedGroup ? t(locale, "toggleExpand") : t(locale, "toggleCollapse")) +
                        " · " + label}
                      data-testid={`table-group-toggle-${group.key}`}
                      onClick={() =>
                        setCollapsedGroups((current) => ({
                          ...current,
                          [group.key]: !(current[group.key] === true),
                        }))
                      }
                      className="focus-ring db-group-toggle u-interactive"
                    >
                      <ChevronRight className={groupChevronClass(!collapsedGroup)} />
                      {group.optionId === null || scalar ? <span className="truncate">{label}</span> :
                        <OptionChip option={{id:group.optionId,name:label,color:group.color}}
                          status={groupedProperty?.type === "STATUS"} />}
                      <span className="db-group-count">{groupCount}</span>
                    </button>
                  </td>
                </tr>
                {renderSlots(byGroup.get(group.key) ?? [])}
                {!collapsedGroup && onAddToGroup && groupedProperty && (
                  <tr>
                    <td colSpan={columns.length+1}>
                      <button type="button" className="db-add-row db-group-add focus-ring"
                        aria-label={t(locale, "newPage") + " · " + label}
                        onClick={()=>onAddToGroup(scalar
                          ? {propertyId:groupedProperty.id, sourceRowId:group.rows[0].id}
                          : {propertyId:groupedProperty.id, optionId:group.optionId})}>
                        <Plus className="size-4" />{t(locale,"newPage")}
                      </button>
                    </td>
                  </tr>
                )}
                {footerSpec.length > 0 && (
                  <tr className="text-xs">
                    {renderFooterCells(
                      (propertyId) => groupFooterByProperty.get(propertyId),
                      (name) => `table-footer-${group.key}-${name}`,
                    )}
                  </tr>
                )}
              </tbody>
            );
          })
        ) : (
          <tbody>
            {orderedRows.length === 0 && !onAddRow && (
              <tr>
                <td colSpan={columns.length + 1} data-testid="table-empty" className="px-3 py-6 text-sm text-muted">
                  {searchingTail ? t(locale, "loading") : searchActive ?
                    (locale.startsWith("zh") ? "未找到匹配的记录" : "No matching rows") : t(locale, "dbNoRows")}
                </td>
              </tr>
            )}
            {renderSlots(rowMotion.rows.filter(slot => slot.group === undefined))}
            {onAddRow && (
              <tr data-testid={orderedRows.length === 0 ? "table-empty" : undefined}>
                <td colSpan={columns.length + 1}>
                  <button type="button" data-testid="table-add-row" onClick={onAddRow}
                    aria-label={t(locale, "newRow")} className="db-add-row focus-ring">
                    <Plus className="size-4" />{t(locale, "newPage")}
                  </button>
                </td>
              </tr>
            )}
          </tbody>
        )}
        {(!groups || groups.length === 0) && footerByProperty.size > 0 && (
          <tfoot>
            <tr className="text-xs">
              {renderFooterCells(
                (propertyId) => footerByProperty.get(propertyId),
                (name) => `table-footer-${name}`,
              )}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
