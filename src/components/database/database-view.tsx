"use client";

import { useDatabaseSources, type Picker } from "./source-switcher";
import { layoutOf } from "@/lib/dashboard";
import { RecordDiscussionLayout } from "../discussions/display";
import { RecordMenu } from "./row-discussions";

import { updateLoadedCell, type RowBoundary } from "./loaded-rows";
import { useRowDiscussions } from "./use-row-discussions";
import { movedRow, type SavedMove } from "./move-projection";
import { useSavedMoves } from "./use-saved-moves";
import { useLoadedRows } from "./use-loaded-rows";
import { notifyRowChanges, notifyViewChange, trackRowWrite } from "@/lib/row-sync";
import { savedRow } from "@/lib/autofill-rules";
import { autofillOptions } from "@/lib/autofill-batch";
import { fieldPrompt } from "@/lib/property-autofill";
import { useAutofill } from "../use-autofill";
import { undoSchedule, type DateEdit, type ScheduleConfig } from "@/lib/calendar-schedule";
import { PageGlyph } from "@/components/page-glyph";
import { canonicalJson } from "@/lib/page-snapshots";
import { ActiveDocument } from "../split-pane";
import { needsAllRows } from "@/lib/database-windows";
import { exposeView, visibleRowSnapshot } from "@/lib/agent-view";
import { useWeekStart } from "@/components/ui/week-start";
import { weekStartsOnForLocale } from "@/components/ui/calendar-grid";
import { primaryColumn } from "@/lib/database-primary";
import dynamic from "next/dynamic";

import {
  FormBuilder, LazyCalendarView, LazyChartView, LazyDatabaseCanvas, LazyFeed,
  LazyFormView, LazyMapView, LazyTimelineView,
} from "./view-content";
import {
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { PromptDialog } from "@/components/prompt-dialog";
import { useAction } from "@/lib/actions-client";
import { useUndoRedo } from "@/components/providers/undo-redo-provider";
import { bulkEffectCommand } from "@/lib/undo-bulk";
import { useRouter } from "next/navigation";
import { useViewNavigation } from "./view-navigation";
import { rowOpenMode } from "@/lib/database-navigation";
import { BulkEditor } from "./bulk-editor";
import { type CellDelta, invertCellChanges } from "@/lib/bulk-cells";
import { TableSelection } from "./table-selection";
import { Inbox, RotateCcw, X } from "lucide-react";
import {
  createPropertyAction as rawCreatePropertyAction,
  createRowAction as rawCreateRowAction,
  createViewAction as rawCreateViewAction,
  deletePropertyAction as rawDeletePropertyAction,
  deleteRowAction as rawDeleteRowAction,
  duplicateDatabaseAction as rawDuplicateDatabaseAction,
  duplicateViewAction as rawDuplicateViewAction,
  importCsvAction as rawImportCsvAction,
  createRowFromTemplateAction as rawCreateRowFromTemplateAction,
  listDeletedRowsAction as rawListDeletedRowsAction,
  loadMoreDatabaseRowsAction as rawLoadMoreDatabaseRowsAction,
  moveBoardCardAction as rawMoveBoardCardAction,
  rescheduleRowAction as rawRescheduleRowAction,
  saveRowAsTemplateAction as rawSaveRowAsTemplateAction,
  setPropertyValueAction as rawSetPropertyValueAction,
  editSelectedCellsAction as rawEditSelectedCellsAction,
  setRelationTwoWayAction as rawSetRelationTwoWayAction,
  setSubItemParentAction as rawSetSubItemParentAction,
  submitFormAction as rawSubmitFormAction,
  updatePropertyAction as rawUpdatePropertyAction,
  updateViewAction as rawUpdateViewAction } from "@/server/actions/database";
import {
  restorePageAction as rawRestorePageAction,
  toggleSchemaLockAction as rawToggleSchemaLockAction,
  updatePageAction as rawUpdatePageAction } from "@/server/actions/pages";
import { guarded } from "@/lib/actions-client";

// Every action call in this screen goes through the transport guard, so a
// dropped connection becomes a `{ error }` result instead of an unhandled
// rejection. `useAction` (inside the component) adds the toast/refresh wrapper
// for the relation controls; these aliases keep the other call sites safe.
const createPropertyAction = guarded(rawCreatePropertyAction) as typeof rawCreatePropertyAction;
const createRowAction = guarded(rawCreateRowAction) as typeof rawCreateRowAction;
const createViewAction = guarded(rawCreateViewAction) as typeof rawCreateViewAction;
const deletePropertyAction =
  guarded(rawDeletePropertyAction) as typeof rawDeletePropertyAction;
const deleteRowAction = guarded(rawDeleteRowAction) as typeof rawDeleteRowAction;
const duplicateDatabaseAction =
  guarded(rawDuplicateDatabaseAction) as typeof rawDuplicateDatabaseAction;
const duplicateViewAction =
  guarded(rawDuplicateViewAction) as typeof rawDuplicateViewAction;
const importCsvAction = guarded(rawImportCsvAction) as typeof rawImportCsvAction;
const createRowFromTemplateAction =
  guarded(rawCreateRowFromTemplateAction) as typeof rawCreateRowFromTemplateAction;
const listDeletedRowsAction =
  guarded(rawListDeletedRowsAction) as typeof rawListDeletedRowsAction;
const loadMoreDatabaseRowsAction =
  guarded(rawLoadMoreDatabaseRowsAction) as typeof rawLoadMoreDatabaseRowsAction;
const rescheduleRowAction = guarded(rawRescheduleRowAction) as typeof rawRescheduleRowAction;
const moveBoardCardAction = guarded(rawMoveBoardCardAction) as typeof rawMoveBoardCardAction;
const saveRowAsTemplateAction =
  guarded(rawSaveRowAsTemplateAction) as typeof rawSaveRowAsTemplateAction;
const editSelectedCellsAction = guarded(rawEditSelectedCellsAction) as typeof rawEditSelectedCellsAction;
const setPropertyValueAction =
  guarded(rawSetPropertyValueAction) as typeof rawSetPropertyValueAction;
const setRelationTwoWayAction =
  guarded(rawSetRelationTwoWayAction) as typeof rawSetRelationTwoWayAction;
const setSubItemParentAction =
  guarded(rawSetSubItemParentAction) as typeof rawSetSubItemParentAction;
const submitFormAction = guarded(rawSubmitFormAction) as typeof rawSubmitFormAction;
const updatePropertyAction =
  guarded(rawUpdatePropertyAction) as typeof rawUpdatePropertyAction;
const updateViewAction = guarded(rawUpdateViewAction) as typeof rawUpdateViewAction;
const restorePageAction = guarded(rawRestorePageAction) as typeof rawRestorePageAction;
const toggleSchemaLockAction =
  guarded(rawToggleSchemaLockAction) as typeof rawToggleSchemaLockAction;
const updatePageAction = guarded(rawUpdatePageAction) as typeof rawUpdatePageAction;
import { toast } from "sonner";
import {
  applyView,
  searchViewRows,
  parseViewConfig,
  rowColor,
  type QueryProperty,
  type QueryRow,
  type ViewConfig } from "@/lib/database-query";
import { AGGREGATION_FUNCTIONS, type AggregationFn } from "@/lib/aggregations";
import { chartKind, type ChartFilter } from "@/lib/chart-options";
import type { RowColorRule } from "@/lib/row-color-rules";
import { reorderColumns, setColumnWidth, type ColumnLayout } from "@/lib/column-layout";
import { fitDatabaseTable, layoutPatch, previewOrder, tableColumnLayout, TABLE_ACTION_WIDTH } from "./table-columns";
import type { PropertyLayout } from "@/lib/property-layout-engine";
import type { DependencyEdge } from "@/lib/dependencies";
import {
  buildSubIssueTree,
  canMoveSubIssue,
  dependencyTree as buildSubIssueDependencyTree,
  describeRollup as describeSubIssueRollup,
  flattenTree as flattenSubIssueTree,
  moveSubIssue,
  rollupEstimates,
  type DependencyEdge as SubIssueDependencyEdge,
  type NodeRollup,
} from "@/lib/sub-issues";
import { buildRelationState, mutualRelationCount, rowValueReaders } from "./row-values";
export { buildRelationState, mutualRelationCount, rollupCellFromPairs } from "./row-values";
export type { RelationPairIndex, BuiltRelationState } from "./row-values";
import { normalizeRelationConfig } from "@/lib/relation-config";
import {
  canEditSchema,
  describeLock,
  toggleLock,
  type LockRole,
  type LockState } from "@/lib/database-lock";
import { childrenOf as subItemChildrenOf } from "@/lib/sub-items";
import { CARD_SIZES, type CardSizeName } from "@/lib/view-presets";
import type { RelationData } from "@/server/queries";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type DBProperty,
  type DBRow,
  type DBView } from "@/components/database/database-types";
import {
  DatabaseViewTabs,
  type ViewTypeName,
} from "@/components/database/view-tabs";
import { inViewOrder, replaceVisibleOrder } from "@/lib/view-order";
import { reverseBoardMove, sameIds, type BoardChange, type BoardDrop } from "@/lib/board-move";
import { ViewGroups } from "./view-groups";
import { DatabaseViewToolbar } from "@/components/database/view-toolbar";
import { DatabaseDescription } from "./database-description";
import { DatabasePeek } from "@/components/database/database-peek";
import { refreshDatabaseRowsAction } from "@/server/actions/database";
import { DatabaseActions } from "@/components/database/database-actions";

import { Dialog } from "@/components/ui/dialog";
import { t } from "@/lib/i18n";
import {
  resolveDefaultTemplate,
  type DatabaseTemplate,
} from "@/lib/database-templates";

export type {
  DBProperty,
  DBRow,
  DBView,
  HeaderConfig,
} from "@/components/database/database-types";
import { stableTime } from "@/lib/time";
import { NewPropertyPopover, type PropertyPlacement } from "./new-property";
import {
  TableView,
  ListView,
  BoardView,
  GalleryView,
  resolveTableRowHeight,
  skeletonCount,
  type TableFooterCalculation,
  type TableRowHeight,
  type ViewKind,
} from "./view-renderers";

function ViewFallback() {
  return <Skeleton variant="table" rows={6} cols={4} />;
}

/**
 * The dependency editor is only needed while a row peek is open; keeping it in
 * its own chunk protects the database route's first-load budget.
 */
const LazyRowDependencies = dynamic(
  () =>
    import("@/components/database/row-dependencies").then((mod) => ({
      default: mod.RowDependencies,
    })),
  { ssr: false },
);
const LazyPropertyOptionsEditor = dynamic(
  () =>
    import("@/components/database/property-options-editor").then((mod) => ({
      default: mod.PropertyOptionsEditor,
    })),
  { ssr: false },
);

export {
  COLOR_CHOICES,
  CONTROL_CLASS,
  OPTION_FOREGROUND,
} from "@/components/database/database-types";

/**
 * A saved row template as the database view receives it. The display fields
 * (name/icon) are always present; the planner inputs (`config.values`,
 * `content`, `isDefault`) are optional so the view typechecks against today's
 * `getDatabase` projection and lights up automatically once it exposes them
 * (docs/specs/database-deep.md R89.16). Everything below is additive.
 */
type ViewTemplate = {
  id: string;
  name: string;
  icon: string | null;
  recurrence?: string | null;
  /** `Template.nextRunAt` — the scheduler's next due instant (R89.17). */
  nextRunAt?: string | Date | null;
  /** `Template.lastRunAt` — when the scheduler last materialized a row. */
  lastRunAt?: string | Date | null;
  /** `Template.paused` — keeps the cadence but stops the cron (R31.22). */
  paused?: boolean;
  /** `Template.config`, the saved `{ values }` property defaults. */
  config?: { values?: { propertyId: string; value: unknown }[] } | null;
  /** `Template.content` (a ProseMirror doc once the query exposes it). */
  content?: unknown;
  isDefault?: boolean;
};

/**
 * Project a view template onto `@/lib/database-templates`' input shape. The
 * planner spreads `content` as an array of body blocks, so a non-array value
 * (e.g. the `{ type: "doc", content: [...] }` a row stores) is treated as
 * "no body the planner can represent" rather than spread blindly.
 */
function toEngineTemplate(template: ViewTemplate): DatabaseTemplate {
  return {
    id: template.id,
    name: template.name,
    icon: template.icon,
    isDefault: template.isDefault,
    content: Array.isArray(template.content) ? template.content : null,
    propertyDefaults: Object.fromEntries(
      (template.config?.values ?? []).map((value) => [value.propertyId, value.value]),
    ),
  };
}

/**
 * A GALLERY view's forced `cardSize`, or `undefined` when the stored value is
 * absent / not one of the known presets. Returning `undefined` keeps the card
 * size following the measured container, exactly as before.
 */
function normalizeCardSize(value: unknown): CardSizeName | undefined {
  if (typeof value !== "string") return undefined;
  return Object.prototype.hasOwnProperty.call(CARD_SIZES, value)
    ? (value as CardSizeName)
    : undefined;
}

/**
 * A view's CHART aggregation, or `undefined` when the stored value is not one
 * of the aggregations the chart engine knows. `undefined` keeps `ChartView`'s
 * own row-count default, so an unstyled view is unchanged.
 */
function normalizeChartAggregate(value: unknown): AggregationFn | undefined {
  return typeof value === "string" &&
    AGGREGATION_FUNCTIONS.some((fn) => fn.id === value)
    ? (value as AggregationFn)
    : undefined;
}

/**
 * A TABLE view's persisted footer calculations (`config.footer`), or `undefined`
 * when the stored value is absent, empty or unusable. Only entries that name a
 * property id and a function the aggregator knows survive, so a stale or
 * hand-edited value can never hide the footer's own fallback: with no usable
 * pair `TableView` still summarises the view's `aggregationPropertyId` column —
 * or shows no footer at all — exactly as it rendered before this option existed.
 */
function normalizeFooterCalculations(
  value: unknown,
): TableFooterCalculation[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries: TableFooterCalculation[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const candidate = entry as { propertyId?: unknown; fn?: unknown };
    const propertyId = candidate.propertyId;
    const fn = candidate.fn;
    if (typeof propertyId !== "string" || propertyId === "") continue;
    if (typeof fn !== "string") continue;
    if (!AGGREGATION_FUNCTIONS.some((aggregation) => aggregation.id === fn)) continue;
    entries.push({ propertyId, fn: fn as AggregationFn });
  }
  return entries.length > 0 ? entries : undefined;
}

/* ---------------------------------------------------------------------------
   Design-system wiring maps (wave 2)

   The container owns the "presentation + wiring" the design system asks for,
   but every decision a reviewer would want to prove without a DOM is a pure
   mapping here: view type → skeleton count, persisted `rowHeight` → the
   renderer's mode, and a view config → the props `TableView` receives. The JSX
   below only consumes these, so the markup and the mapping cannot disagree.
   --------------------------------------------------------------------------- */

/** View type → the renderer family `SKELETON_COUNTS` (`./view-renderers`) names. */
export const VIEW_SKELETON_KIND: Record<string, ViewKind> = {
  TABLE: "table",
  BOARD: "boardCards",
  LIST: "list",
  GALLERY: "gallery",
  CALENDAR: "calendar",
  TIMELINE: "timeline",
  CHART: "chart",
  FORM: "form",
};

/** How many skeleton rows/cards a view draws while its rows load. */
export function viewSkeletonCount(viewType: string): number {
  return skeletonCount(VIEW_SKELETON_KIND[viewType] ?? "table");
}

/** View types whose renderer draws its own layout-matching loading skeleton. */
export const LOADABLE_VIEW_TYPES: readonly string[] = [
  "TABLE",
  "LIST",
  "BOARD",
  "GALLERY",
  "FORM",
];

/** Whether `viewType`'s renderer owns the loading state (vs. the container). */
export function viewSupportsLoading(viewType: string): boolean {
  return LOADABLE_VIEW_TYPES.includes(viewType);
}

/** Row-height choices, densest to roomiest, in menu order. */
export const TABLE_ROW_HEIGHT_OPTIONS: readonly {
  value: TableRowHeight;
  label: string;
}[] = [
  { value: "short", label: "Short" },
  { value: "medium", label: "Medium" },
  { value: "tall", label: "Tall" },
];

/**
 * The persisted table options a `TableView` receives: the row-height mode and
 * the per-column footer spec, both read off the same view config so a reload
 * restores exactly what the user saved. `footer` is `undefined` when the config
 * has none, which keeps the renderer's own `aggregationPropertyId` fallback.
 */
export function tableViewWiring(config: unknown): {
  rowHeight: TableRowHeight;
  footer: TableFooterCalculation[] | undefined;
} {
  const raw = (config ?? {}) as { rowHeight?: unknown; footer?: unknown };
  return {
    rowHeight: resolveTableRowHeight(raw.rowHeight),
    footer: normalizeFooterCalculations(raw.footer),
  };
}

export { PROPERTY_TYPE_LABELS, propertyTypeLabel } from "@/lib/property-catalog";

/**
 * The viewer's lock role as the *client* can know it. `DatabaseView` is not yet
 * handed the workspace role — the route (`page.tsx`) passes only `editable` —
 * so the strongest role the client can justify is "an editor is owner-capable".
 * That mirrors the page actions menu's own rule ("the Lock toggle must stay
 * reachable on a locked page, or it could never be unlocked") and keeps the
 * database's unlock path reachable from the toolbar; `canEditSchema` still fails
 * closed for a viewer without edit access. The server action re-derives the real
 * role and owns the owner-only unlock, so this only decides whether the toolbar
 * *offers* the control, never whether the write is allowed (R89.24: "hiding
 * buttons is cosmetic").
 */
export function clientLockRole(editable: boolean): LockRole {
  return { isOwner: editable, isMember: editable };
}

/**
 * The pure decision behind the database schema-lock toolbar control (R89.24).
 * `canEditSchema` gates the interactive toggle — an `editSchema` holder gets it,
 * everyone else keeps the read-only lock chip — and `toggleLock` derives the
 * value a click persists, so the control is unit-testable without a DOM. The
 * component routes the action through this function; the server re-checks the
 * same policy before writing.
 */
export function schemaLockToggle(
  lockState: LockState,
  role: LockRole,
): { canToggle: boolean; nextLocked: boolean } {
  return {
    canToggle: canEditSchema(lockState, role),
    nextLocked: toggleLock(lockState).locked,
  };
}

/**
 * The virtual table column that surfaces a row's dependency indicator
 * (`@/lib/dependencies`, spec R89.31). It is not a stored property: it is
 * appended to the table's schema only while the caller supplies blocking
 * edges, its cells are derived (`computedFor`), and its header controls are
 * made inert below — so it never reads or writes a `PropertyValue` and an
 * ordinary database renders exactly as before.
 */
const DEPENDENCY_COLUMN_ID = "__dependencies__";

/**
 * The additive fields the sub-items engine (`@/lib/sub-items`) reads off a
 * row. `subOfId` is persisted on `Page`, `position` is the sibling order; the
 * engine's own vocabulary stays `parentId`/`order`.
 */
type SubItemFields = { subOfId?: string | null; position?: number };
type SubItemDisplayRow = QueryRow & { parentId: string | null; order?: number };

/**
 * fix04 — additive bridges onto the newer sub-issue / relation / rollup engines
 * (`@/lib/sub-issues`, `@/lib/relation-pairs`, `@/lib/rollup-config`). Each
 * helper below is pure and exported so the mapping onto the view's row / config
 * shapes is node-testable without a DOM; `DatabaseView` is the only caller.
 */

/** Persisted sub-items are one level deep; deeper rows surface as orphans. */
export const SUB_ISSUE_MAX_DEPTH = 1;

/** `@/lib/dependencies` edges (`from` blocks `to`) → sub-issues blocking edges. */
export function toSubIssueEdges(edges: readonly DependencyEdge[]): SubIssueDependencyEdge[] {
  return edges.map((edge) => ({ blockerId: edge.from, blockedId: edge.to }));
}

/**
 * Give each blocking edge the stable id the timeline arrow router needs. The
 * pair is unique (`RowDependency` has a compound unique index), so the id is
 * deterministic across renders and server refreshes.
 */
export function toTimelineEdges(
  edges: readonly DependencyEdge[],
): { id: string; from: string; to: string }[] {
  return edges.map((edge) => ({
    id: `${edge.from}:${edge.to}`,
    from: edge.from,
    to: edge.to,
  }));
}

export type SubIssueLayout = {
  /** The visible rows, depth-first, with collapsed subtrees folded shut. */
  rows: QueryRow[];
  /** Per-row estimate/done roll-up keyed by row id (`@/lib/sub-issues`). */
  rollups: Map<string, NodeRollup>;
  /** Rows the tree could not place (unknown parents, depth cap, cycles). */
  orphans: string[];
  /** One concrete closed walk per parent cycle. */
  cycles: string[][];
};

/**
 * Map the view's rows onto the sub-issue forest and back: nest through
 * `buildSubIssueTree`, resolve the visible rows (honouring `collapsedIds`) with
 * `flattenTree`, and roll estimates up with `rollupEstimates`. Rows the tree
 * could not place are appended so no data is ever dropped from the surface.
 */
export function layoutSubIssues(
  rows: readonly SubItemDisplayRow[],
  collapsedIds: Iterable<string> = [],
  options: { maxDepth?: number } = {},
): SubIssueLayout {
  const built = buildSubIssueTree(rows, {
    maxDepth: options.maxDepth ?? SUB_ISSUE_MAX_DEPTH,
  });
  const flat = flattenSubIssueTree(built.tree, { collapsedIds });
  return {
    rows: [...flat.map((entry) => entry.row), ...built.orphans],
    rollups: rollupEstimates(built.tree),
    orphans: built.orphans.map((row) => row.id),
    cycles: built.cycles,
  };
}

type DatabaseViewProps = {
  databasePageId: string;
  workspaceId: string;
  workspaceSlug: string;
  viewerId?: string;
  inlineKey?: string;
  initialViewId?: string;
  templates: ViewTemplate[];
  relationData: Record<string, RelationData>;
  databases: { id: string; title: string; icon: string | null }[];
  properties: DBProperty[];
  views: DBView[];
  rows: DBRow[];
  /** Opaque keyset token for the next row window (`null` at the end). */
  nextRowCursor?: string | null;
  /** Workspace members offered by PEOPLE cells (multi-user assignment). */
  members?: { id: string; name: string }[];
  editable: boolean;
  canShare?: boolean;
  /** Blocking edges (`from` blocks `to`) driving the dependency indicator. */
  dependencyEdges?: DependencyEdge[];
  /** `Page.schemaLocked`: whether the database's structure is frozen (R89.24). */
  schemaLocked?: boolean;
  /** Property ids frozen by the per-property lock (R89.24 refinement). */
  lockedPropertyIds?: string[];
  /**
   * The caller is still fetching this database's rows/views: each view renders
   * its own layout-matching skeleton (and the toolbar stays put, so nothing
   * shifts when the data lands). Additive and defaulted, so an existing caller
   * renders exactly as before.
   */
  loading?: boolean;
  /** UI language (matches the tracker and cycles). */
  locale: string;
  sourceIds?: string[];
  manageSources?: boolean;
};

export function DatabaseView(props: DatabaseViewProps) {
  const { picker, switcher, missing, alternate } = useDatabaseSources(props);
  if (missing) return missing;
  return <DatabaseViewBody
    {...props} {...alternate} key={alternate?.databasePageId ?? props.databasePageId}
    editable={props.editable && (alternate?.editable ?? true)}
    inlineKey={alternate ? (props.inlineKey || "attached." + props.databasePageId) : props.inlineKey}
    sourcePicker={picker} sourceSwitcher={switcher}
  />;
}

function DatabaseViewBody({
  sourcePicker,
  sourceSwitcher,
  locale,
  databasePageId,
  workspaceId,
  workspaceSlug,
  viewerId = "local",
  inlineKey,
  initialViewId,
  templates,
  relationData,
  databases,
  properties,
  views: serverViews,
  rows: serverRows,
  members,
  editable,
  canShare = false,
  dependencyEdges = [],
  schemaLocked = false,
  lockedPropertyIds,
  loading = false,
  nextRowCursor = null,
}: DatabaseViewProps & { sourcePicker?: Picker; sourceSwitcher: React.ReactNode }) {
  const router = useRouter();
  const [changing, startTransition] = useTransition();
  const { run: runAction } = useAction(locale);
  const { push: pushGlobal, pushPending } = useUndoRedo();
  const { initialRows, storedViews, confirmMove, confirmColumns } = useSavedMoves(serverRows, serverViews);
  const [scheduleTools, setScheduleTools] = useState<HTMLDivElement | null>(null);
  const [formToolbar, setFormToolbar] = useState<HTMLDivElement | null>(null);
  const [extraRows, setExtraRows] = useState<DBRow[]>([]);
  const [extraDependencyEdges, setExtraDependencyEdges] = useState<DependencyEdge[]>([]);
  const [rowCursor, setRowCursor] = useState<string | null>(nextRowCursor);
  const [loadingMoreRows, setLoadingMoreRows] = useState(false);
  const [failedWindow, setFailedWindow] = useState<string | null>(null);
  const readingWindow = useRef(false);
  // The server supplies cursor one on every refresh. After loading more,
  // keep the furthest boundary, including when its last row is trashed.
  const [through, setThrough] = useState<RowBoundary>();
  useEffect(() => {
    if (!nextRowCursor && through) {
      setExtraRows([]);
      setExtraDependencyEdges([]);
      setThrough(undefined);
    }
    if (!through || !nextRowCursor) setRowCursor(nextRowCursor);
  }, [nextRowCursor, through]);
  const loadedRows = useMemo(() => {
    const seen = new Set(initialRows.map((row) => row.id));
    return [...initialRows, ...extraRows.filter((row) => !seen.has(row.id))];
  }, [initialRows, extraRows]);
  const rows = useRowDiscussions(databasePageId, loadedRows, locale);
  const allDependencyEdges = useMemo(() => {
    const seen = new Set(
      dependencyEdges.map((edge) => `${edge.from}\u0000${edge.to}`),
    );
    return [
      ...dependencyEdges,
      ...extraDependencyEdges.filter(
        (edge) => !seen.has(`${edge.from}\u0000${edge.to}`),
      ),
    ];
  }, [dependencyEdges, extraDependencyEdges]);
  /**
   * R89.24 — the schema lock is optimistic while the server write is in
   * flight: the toolbar flips immediately, and a refused write (e.g. a member
   * trying to unlock a locked database, which only the owner may do) reverts the
   * chip and surfaces the action's error. Seeded from the `schemaLocked` prop and
   * re-synced whenever the server echoes a new value.
   */
  const [schemaLockedState, setSchemaLockedState] = useState(schemaLocked);
  const propertyAnchor = useRef<HTMLButtonElement | null>(null);
  const [addingProperty, setAddingProperty] = useState(false);
  const [createdColumnId, setCreatedColumnId] = useState<string | null>(null);
  const [placement, placeProperty] = useState<PropertyPlacement>();
  const showNewProperty = (anchor: HTMLButtonElement, position?: PropertyPlacement) => {
    if (!editable || schemaLockedState) return;
    const same = propertyAnchor.current === anchor;
    placeProperty(position);
    propertyAnchor.current = anchor;
    setAddingProperty(current => !same || !current);
  };
  useEffect(() => {
    if (!createdColumnId || !properties.some(property => property.id === createdColumnId)) return;
    const header = document.querySelector<HTMLElement>('[data-db-column="' + CSS.escape(createdColumnId) + '"]');
    header?.scrollIntoView({ inline: "nearest", block: "nearest" });
    setCreatedColumnId(null);
  }, [createdColumnId, properties]);
  const [editingProperty, setEditingProperty] = useState<string | null>(null);
  const [optionsEditor, setOptionsEditor] = useState<DBProperty | null>(null);
  const [peek, setPeek] = useState<DBRow | null>(null);
  useLoadedRows(databasePageId, {
    head: initialRows, rows: extraRows, peekId: peek?.id, hasMore: !!rowCursor, through,
  }, setExtraRows, setPeek, locale);
  // Mount in the click's render. Keep the last row alive until the actual
  // surface exit ends, including when a close is reversed by opening a row.
  const [peekMounted, setPeekMounted] = useState(false);
  // Retains the last opened row so the panel can animate out after `peek` clears.
  const peekRowRef = useRef<DBRow | null>(null);
  // Keep the selected ID but always display the newest row after refresh.
  // A newly created row may still be outside the loaded cursor window.
  if (peek) peekRowRef.current = rows.find(row => row.id === peek.id) ?? peek;
  const shownPeek = peekRowRef.current;
  const peekId = peek?.id ?? null;
  /**
   * Destructive-action gates: the property awaiting a `ConfirmDialog`, the row
   * id awaiting one, and whether the schema-lock write is in flight (drives the
   * toolbar `Switch`'s pending spinner).
   */
  const [propertyToDelete, setPropertyToDelete] = useState<DBProperty | null>(null);
  const [rowToDelete, setRowToDelete] = useState<string | null>(null);
  /** Table multi-selection for bulk row actions (trash → one undo step). */
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [lockPending, setLockPending] = useState(false);
  const [deletedRows, setDeletedRows] = useState<
    { id: string; title: string; icon: string | null; deletedAt: string }[] | null
  >(null);
  const rowsSurface = useRef<HTMLDivElement | null>(null);
  // WebKit can keep the focused Load more button at the bottom after a
  // page is appended. Preserve the window the reader was actually viewing.
  const appendOrigin = useRef<{ main: HTMLElement; top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const saved = appendOrigin.current;
    if (!saved) return;
    appendOrigin.current = null;
    const { main, top, height } = saved;
    const restore = () => {
      if (!main.isConnected) return;
      const growth = main.scrollHeight - height;
      if (growth > 0 && Math.abs(main.scrollTop - top - growth) < 4)
        main.scrollTop = top;
    };
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [extraRows]);
  const tableOrder = useRef<string[]>([]);
  const [openedOrder, setOpenedOrder] = useState<string[]>([]);

  // A server refresh (after a successful lock write, or a concurrent change)
  // re-delivers `schemaLocked`; adopt it so the optimistic buffer never drifts
  // from the persisted value.
  useEffect(() => {
    setSchemaLockedState(schemaLocked);
  }, [schemaLocked]);

  useEffect(() => {
    if (peekId) setPeekMounted(true);
  }, [peekId]);

  const views = useMemo(() => storedViews.map(view => {
    const type = layoutOf(view);
    return type === view.type ? view : { ...view, type };
  }), [storedViews]);
  const [newViewId, nameNewView] = useState<string>();
  const [nameFocus, focusViewName] = useState(false);
  const viewRail = useRef<HTMLDivElement>(null);
  const tabs = useViewNavigation(workspaceSlug, databasePageId, views, locale, () => {
    setSelectedRowIds([]);
    nameNewView(undefined);
    focusViewName(false);
    setPeek(null);
  },inlineKey,initialViewId);
  const { active: activeView, select: selectView } = tabs;
  const primary =
    primaryColumn(properties) ?? null;

  // Each view owns its optimistic state. A delayed echo for a different
  // tab or a previous drag must never replace the latest column widths.
  const pendingConfig = useRef(new Map<string, ViewConfig>());
  const [optimisticViews, setOptimisticViews] = useState(new Map<string, ViewConfig>());
  const viewConfig = useMemo(() =>
    (activeView && optimisticViews.get(activeView.id)) ?? parseViewConfig(activeView?.config), [activeView, optimisticViews]);
  const openMode = rowOpenMode(activeView?.type ?? "TABLE", viewConfig.openPagesIn);
  const releaseConfig = (id: string, expected: ViewConfig) => {
    if (pendingConfig.current.get(id) !== expected) return;
    pendingConfig.current.delete(id);
    setOptimisticViews(new Map(pendingConfig.current));
  };
  useEffect(() => {
    for (const [id, intended] of optimisticViews) {
      const view = views.find(v => v.id === id);
      if (!view || canonicalJson(intended) === canonicalJson(parseViewConfig(view.config))) {
        releaseConfig(id, intended);
      }
    }
  }, [views, optimisticViews]);
  const [viewSearch, setViewSearch] = useState("");
  const [newRowId, setNewRowId] = useState<string | null>(null);
  const savedOrder = activeView?.type === "GALLERY" ? viewConfig.gallery?.order : viewConfig.itemOrder;
  const ordered = useMemo(() => {
    const { rows: filteredRows } = applyView(
      rows as unknown as QueryRow[],
      properties as unknown as QueryProperty[],
      viewConfig,
    );
    return viewConfig.sorts?.length ? filteredRows : inViewOrder(filteredRows, savedOrder);
  }, [savedOrder, properties, rows, viewConfig]);
  const viewRows = useMemo(() => searchViewRows(ordered, properties as QueryProperty[], viewConfig, viewSearch),
    [ordered, properties, viewConfig, viewSearch]);
  const paneActive = useContext(ActiveDocument);
  const weekStart = useWeekStart(weekStartsOnForLocale(locale));
  useEffect(() => {
    if (!activeView) return;
    const snapshot = visibleRowSnapshot(viewRows, selectedRowIds, !!rowCursor);
    // Changing filters or refreshing must not leave hidden rows in a bulk edit.
    if (snapshot.selected.length !== selectedRowIds.length) setSelectedRowIds(snapshot.selected);
    if (!paneActive) return;
    return exposeView({
      databaseId: databasePageId, viewId: activeView.id, peekId, weekStart, locale,
      ...snapshot, selected:snapshot.selected.slice(0,1000),
    }, () => setSelectedRowIds([]));
  }, [paneActive, activeView, databasePageId, peekId, selectedRowIds, viewRows, rowCursor, weekStart, locale]);
  useEffect(() => {
    if (!newRowId) return;
    const row = rows.find(candidate => candidate.id === newRowId);
    if (!row) return;
    const target = rowsSurface.current?.querySelector<HTMLInputElement|HTMLTextAreaElement>(
      '[data-db-row="' + CSS.escape(row.id) + '"] [data-db-name]',
    );
    setNewRowId(null);
    if (target) {
      target.focus();
      target.select();
    } else if (openMode === "page") {
      router.push("/w/" + workspaceSlug + "/" + row.id);
    } else {
      setPeek(row);
    }
  }, [newRowId, rows, openMode, router, workspaceSlug]);

  // Row lookup for the side peek: a click on a row resolves its id back to the
  // row object the drawer renders.
  const rowsById = useMemo(
    () => new Map(viewRows.map((row) => [row.id, row] as const)),
    [viewRows],
  );

  /** The row id a `/w/<slug>/<id>` link points at, or `null` for anything else. */
  const rowIdFromHref = (href: string | null): string | null => {
    if (!href) return null;
    const prefix = `/w/${workspaceSlug}/`;
    if (!href.startsWith(prefix)) return null;
    const id = href.slice(prefix.length);
    return id !== "" && !id.includes("/") ? id : null;
  };

  const restoreRowFocus = (id: string) => {
    // Navigation inside the peek may have changed the row since it opened.
    requestAnimationFrame(() => {
      const surface = rowsSurface.current;
      if (!surface || (document.activeElement !== document.body &&
          !document.activeElement?.closest("[data-db-backdrop], [data-testid=peek-drawer]"))) return;
      const field = surface.querySelector<HTMLInputElement>(
        'tr[data-db-row="' + CSS.escape(id) + '"] [data-db-name]',
      );
      const target = field ?? surface.querySelector<HTMLElement>('[data-map-row="' + CSS.escape(id) + '"]') ??
        (activeView?.type === "MAP" ? surface.querySelector(".db-map") : null) ??
        Array.from(surface.querySelectorAll("a[href]")).find(
        link => rowIdFromHref(link.getAttribute("href")) === id,
      );
      if (target instanceof HTMLElement) {
        target.focus({ preventScroll: true });
        // The user can traverse the whole view in the peek, including rows
        // outside the rendered window. Return to a visible keyboard target.
        if (field) {
          const rect=field.getBoundingClientRect();
          const viewport=field.closest(".workspace-main, main")?.getBoundingClientRect();
          const top=(viewport?.top ?? 0) + 48;
          const bottom=(viewport?.bottom ?? window.innerHeight) - 12;
          if (rect.top < top || rect.bottom > bottom) {
            field.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
          }
        }
      }
    });
  };

  const closePeek = () => {
    // A center peek still owns focus during the closing animation. Restore
    // focus from Radix's onCloseAutoFocus once the modal trap is gone.
    if (peek && openMode !== "center") restoreRowFocus(peek.id);
    setPeek(null);
  };

  const openPeek = (row: DBRow) => {
    if (openMode === "page") {
      router.push("/w/" + workspaceSlug + "/" + row.id);
      return;
    }
    if (activeView?.type === "TABLE" && tableOrder.current.length) {
      setOpenedOrder(tableOrder.current);
      setPeek(row);
      return;
    }
    const entries = rowsSurface.current?.querySelectorAll<HTMLElement>("tr[data-db-row], a[href]");
    setOpenedOrder(activeView?.type === "MAP" ? viewRows.map(item => item.id) : Array.from(entries ?? [], entry => entry.dataset.dbRow ??
      rowIdFromHref(entry.getAttribute("href")) ?? ""));
    setPeek(row);
  };

  /**
   * Open a row in the right-hand "side peek" from a click on the row itself, so
   * a database can be browsed inline without navigating away. The row markup
   * belongs to the shared view components, so the click is delegated (capture
   * phase, so it can stop a `next/link` row from navigating): a table `<tr>`
   * opens its row, and in the card/list/gallery/calendar views the row's own
   * link opens the peek in place of the page. Clicks on inline editors and
   * action controls are left untouched, and a click that does not land on a row
   * changes nothing — the view renders exactly as before, only drawing a drawer
   * once a row is actually opened.
   */
  const openRowPeekFromClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as Element | null;
    if (!target || !rowsSurface.current?.contains(target) || event.defaultPrevented ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    const controlSelector =
      "a, button, input, textarea, select, label, [contenteditable='true'], [role='menu'], [role='listbox']";

    const tableRow = target.closest<HTMLElement>("tr[data-db-row]");
    if (tableRow) {
      if (target.closest(controlSelector)) return;
      const row = rowsById.get(tableRow.dataset.dbRow ?? "");
      if (row) openPeek(row);
      return;
    }

    // Card / list / gallery / calendar views: the whole row is a link, so open
    // the peek in place of the navigation. A nested control (a cell editor,
    // a reorder button) keeps its own behaviour; a click on a non-row link is
    // left alone.
    const link = target.closest<HTMLAnchorElement>(`a[href^="/w/${workspaceSlug}/"]`);
    if (!link) return;
    if (
      target.closest(
        "button, input, textarea, select, [contenteditable='true'], [role='menu'], [role='listbox']",
      )
    ) {
      return;
    }
    const id = rowIdFromHref(link.getAttribute("href"));
    const row = id ? rowsById.get(id) : undefined;
    if (!row) return;
    event.preventDefault();
    openPeek(row);
  };

  // R89.30 — sub-issue tree. Rows carry an optional `parentId`/`order` (read
  // defensively: today's flat rows have neither). When the "Sub-tickets" toggle
  // is on the table and list render the forest in depth-first order and fold the
  // descendants of any collapsed parent; when it is off these rows are passed
  // through untouched, so an unmigrated database is byte-for-byte unchanged.
  // This is the `@/lib/sub-issues` engine (depth cap + estimate roll-up +
  // reparent); reparenting uses the persisted parent and the optimistic overlay.
  const [nestSubItems, setNestSubItems] = useState(false);
  const [collapsedSubItems, setCollapsedSubItems] = useState<
    Record<string, string[]>
  >({});
  const [subIssueRowsByView, setSubIssueRowsByView] = useState<
    Record<string, SubItemDisplayRow[]>
  >({});
  const subItemRows = useMemo<SubItemDisplayRow[]>(
    () =>
      viewRows.map((row) => {
        const fields = row as QueryRow & SubItemFields;
        return {
          ...row,
          parentId: fields.subOfId ?? null,
          order: fields.position,
        };
      }),
    [viewRows],
  );
  const effectiveSubItemRows = activeView
    ? subIssueRowsByView[activeView.id] ?? subItemRows
    : subItemRows;
  const collapsedSubItemIds = new Set(
    activeView ? collapsedSubItems[activeView.id] ?? [] : [],
  );
  const subIssueLayout = useMemo(() => {
    const collapsed = activeView ? collapsedSubItems[activeView.id] ?? [] : [];
    return layoutSubIssues(effectiveSubItemRows, collapsed, {
      maxDepth: SUB_ISSUE_MAX_DEPTH,
    });
  }, [effectiveSubItemRows, collapsedSubItems, activeView]);
  const displayRows: QueryRow[] = nestSubItems ? subIssueLayout.rows : viewRows;
  const peekOrder = previewOrder(openedOrder, displayRows, shownPeek?.id ?? "");
  const peekIndex = shownPeek ? peekOrder.indexOf(shownPeek.id) : -1;
  const adjacent = (step: number) => {
    const target = peekIndex >= 0 ? peekOrder[peekIndex + step] : undefined;
    const entry = target && rowsById.get(target);
    return entry ? () => setPeek(entry) : undefined;
  };
  const toggleSubItemCollapse = (parentId: string) => {
    if (!activeView) return;
    setCollapsedSubItems((previous) => {
      const current = previous[activeView.id] ?? [];
      const next = current.includes(parentId)
        ? current.filter((id) => id !== parentId)
        : [...current, parentId];
      return { ...previous, [activeView.id]: next };
    });
  };
  /**
   * Move a row through the pure sub-issue engine for immediate feedback, then
   * persist the same edge. A rejected move (self/cycle/depth) never reaches the
   * server; a server refusal rolls the optimistic tree back.
   */
  const moveSubIssueRow = async (id: string, parentId: string | null) => {
    if (!activeView) return;
    const options = { toParentId: parentId, maxDepth: SUB_ISSUE_MAX_DEPTH };
    if (!canMoveSubIssue(effectiveSubItemRows, id, options).ok) return;
    const previousRows = effectiveSubItemRows;
    const moved = moveSubIssue(effectiveSubItemRows, id, options);
    setSubIssueRowsByView((previous) => ({ ...previous, [activeView.id]: moved }));
    const result = await setSubItemParentAction(id, parentId);
    if ("error" in result) {
      setSubIssueRowsByView((previous) => ({
        ...previous,
        [activeView.id]: previousRows,
      }));
      toast.error(result.error);
      return;
    }
    router.refresh();
  };
  /** Promote a nested row to the top level. */
  const promoteSubIssue = (id: string) => {
    void moveSubIssueRow(id, null);
  };
  /**
   * The row a visible row would nest under: the preceding top-level row in the
   * current view order. A row that is already nested, or the first row, has no
   * target.
   */
  const nestTargetFor = (id: string): DBRow | null => {
    const current = effectiveSubItemRows.find((row) => row.id === id);
    if (!current || current.parentId !== null) return null;
    const index = viewRows.findIndex((row) => row.id === id);
    if (index <= 0) return null;
    const previous = viewRows[index - 1] as DBRow;
    if (previous.subOfId) return null;
    return previous;
  };
  /** The roll-up summary for a sub-issue parent, or `null` for a leaf. */
  const subIssueRollupText = (id: string): string | null => {
    const rollup = subIssueLayout.rollups.get(id);
    return rollup && rollup.count > 1 ? describeSubIssueRollup(rollup) : null;
  };

  // R89.31 — dependency indicator, now driven by the sub-issues engine
  // (`dependencyTree`), which folds the same `{ from, to }` blocking edges into
  // a transitive blocked-by / blocks closure and reports cycles. With no edges
  // the graph is empty, every indicator is blank and no column is added, so an
  // ordinary database renders exactly as before.
  const dependencyGraph = useMemo(
    () => buildSubIssueDependencyTree(toSubIssueEdges(allDependencyEdges)),
    [allDependencyEdges],
  );
  const dependencySummary = (rowId: string): string => {
    const node = dependencyGraph.nodes.get(rowId);
    const blocked = node?.blockedBy.length ?? 0;
    const blocking = node?.blocks.length ?? 0;
    const parts: string[] = [];
    if (blocked > 0) parts.push(`${blocked} ${t(locale, "relationBlockedBy")}`);
    if (blocking > 0) parts.push(`${blocking} ${t(locale, "relationBlocks")}`);
    return parts.join(" · ");
  };
  const blockedRowCount = useMemo(
    () =>
      viewRows.filter(
        (row) => (dependencyGraph.nodes.get(row.id)?.blockedBy.length ?? 0) > 0,
      ).length,
    [viewRows, dependencyGraph],
  );
  const lockState: LockState = {
    locked: schemaLockedState,
    ...(lockedPropertyIds && lockedPropertyIds.length > 0
      ? { lockedPropertyIds }
      : {}),
  };
  // R89.24 — the toolbar control the viewer may see: `canEditSchema` gates the
  // interactive toggle (via `schemaLockToggle`), so a non-editor keeps the
  // read-only chip. `clientLockRole` explains how the role is derived today.
  const lockControl = schemaLockToggle(lockState, clientLockRole(editable));

  // The virtual dependency column, plus the table schema/config that show it.
  // Both are the plain values when there are no edges, so the table is
  // untouched until a caller supplies dependencies.
  const hasDependencyEdges = allDependencyEdges.length > 0;
  const dependencyColumn: DBProperty = {
    id: DEPENDENCY_COLUMN_ID,
    name: `${t(locale, "relationBlocks")} / ${t(locale, "relationBlockedBy")}`,
    type: "FORMULA",
    config: null,
  };
  const isDependencyColumn = (id: string | null) =>
    id === DEPENDENCY_COLUMN_ID;
  const layout = tableColumnLayout(properties, viewConfig, primary?.id, true);
  const viewProperties = inViewOrder(properties, layout.order);
  const tableViewProperties = hasDependencyEdges
    ? [...viewProperties, dependencyColumn]
    : viewProperties;
  const tableViewConfig: ViewConfig = hasDependencyEdges
    ? {
        ...viewConfig,
        visiblePropertyIds: [
          ...(viewConfig.visiblePropertyIds ?? properties.map((p) => p.id)),
          DEPENDENCY_COLUMN_ID,
        ],
      }
    : viewConfig;

  // The virtual column is not a stored property, so its header/toolbar
  // controls would otherwise rename, duplicate or reorder a row that does not
  // exist. These wrappers make every one of them a no-op for that one id.
  const setEditableProperty = (id: string | null) => {
    setEditingProperty(isDependencyColumn(id) ? null : id);
  };
  const renameProperty = (id: string, name: string) => {
    if (isDependencyColumn(id)) return;
    startTransition(async () => {
      await updatePropertyAction(id, { name });
      setEditingProperty(null);
      router.refresh();
    });
  };
  const duplicateProperty = (property: DBProperty) => {
    if (isDependencyColumn(property.id)) return;
    startTransition(async () => {
      await createPropertyAction(
        databasePageId,
        `${property.name} copy`,
        property.type,
      );
      router.refresh();
    });
  };

  // R31.13 — resolve the database's default template through the pure planner
  // so "New row" and the row-creation helpers below share one source of truth.
  // A template flagged `isDefault` wins, with an optional per-view
  // `defaultTemplateId` pin layered on top; today's props expose neither, so
  // this is `null` and New row stays exactly the blank row it has always been.
  const engineTemplates = useMemo(
    () => templates.map(toEngineTemplate),
    [templates],
  );
  const viewDefaultTemplateId = (
    activeView?.config as { defaultTemplateId?: string | null } | null | undefined
  )?.defaultTemplateId;
  // Resolve through the planner, then map back to the raw prop so the creation
  // helper below still sees the original `content` shape.
  const defaultEngineTemplate = resolveDefaultTemplate(engineTemplates, {
    defaultTemplateId: viewDefaultTemplateId ?? null,
  });
  const defaultTemplate = defaultEngineTemplate
    ? templates.find((template) => template.id === defaultEngineTemplate.id) ?? null
    : null;

  const formConfig = viewConfig.form;

  const boardLaneBy = viewConfig.laneBy;
  const boardWipLimits = viewConfig.wipLimits;
  const boardVisibleGroups = viewConfig.visibleGroups;
  const galleryCardSize = normalizeCardSize(viewConfig.cardSize) ?? "medium";

  // GALLERY preview + TABLE options: the persisted per-view choices the settings
  // popovers write. `previewPropertyId` is part of the parsed `viewConfig`, so it
  // is read from there; `footer` and the design-system `rowHeight` are not in the
  // general schema, so — like `laneBy`/`cardSize` above — they are read off the
  // raw view config through `tableViewWiring` and normalised. An absent or
  // unusable value keeps `GalleryView`'s automatic cover, `TableView`'s
  // `aggregationPropertyId` footer fallback and the default medium row height —
  // exactly how both rendered before.
  const galleryPreviewPropertyId = viewConfig.previewPropertyId;
  const { rowHeight, footer: tableFooter } = tableViewWiring(viewConfig);

  const chartType = chartKind(viewConfig.chartType);
  const chartAggregate = normalizeChartAggregate(viewConfig.chartAggregate);
  const boardAggregationPropertyId = viewConfig.aggregationPropertyId;

  const viewDescription = viewConfig.description ?? "";
  const setViewConfig = (patch: Partial<ViewConfig>) => {
    if (!activeView || !editable || schemaLockedState) return;
    const id = activeView.id;
    const base = pendingConfig.current.get(id) ?? viewConfig;
    const next = parseViewConfig({ ...base, ...patch });
    pendingConfig.current.set(id, next);
    setOptimisticViews(new Map(pendingConfig.current));
    startTransition(async () => {
      try {
        const columns = activeView.type === "TABLE" && typeof patch.columnLayout === "string" &&
          Object.keys(patch).every(key => key === "columnLayout" || key === "visiblePropertyIds")
          ? { columnLayout: patch.columnLayout, visiblePropertyIds: next.visiblePropertyIds }
          : undefined;
        const membership = ["filters", "filterMode", "filterTree", "filterBuilder", "breakdown"]
          .some(key => Object.hasOwn(patch, key));
        // A width or order change also has to survive an immediate reload.
        // Only membership changes need to invalidate other projections.
        const result = await trackRowWrite(updateViewAction(id, columns ? { columns } : { config: next }));
        if ("error" in result) {
          toast.error(result.error);
          releaseConfig(id, next);
        } else if (columns) {
          confirmColumns(id, columns);
          releaseConfig(id, next);
        } else {
          // updateViewAction revalidates /w and delivers the new view with
          // the response. A second refresh can race a switch to another tab.
          if (membership) notifyViewChange(id);
        }
      } catch {
        releaseConfig(id, next);
        toast.error(t(locale, "saveFailed"));
        router.refresh();
      }
    });
  };

  /** Persist the database intro text (trimmed, 500-char cap); blank clears it. */
  const saveDescription = (value: string) => {
    const trimmed = value.trim().slice(0, 500);
    if (trimmed === viewDescription) return;
    setViewConfig({ description: trimmed || undefined });
  };

  const colorOf = (row: DBRow): string | null =>
    rowColor(
      row as unknown as QueryRow,
      properties as unknown as QueryProperty[],
      viewConfig.colorRules,
    );

  // The view's flat colour rules, adapted to the conditional-formatting engine
  // (which wraps the condition in a `filter`), so the TableView can tint row
  // background/text via `evaluateRowColors`. The same list is handed to each
  // `Cell` so any `"cell"`-target rules also render. A rule with no `target`
  // (or an unknown one) is treated as `"row"` for back-compat.
  const rowColorRules: RowColorRule[] = (viewConfig.colorRules ?? []).map((rule, index) => ({
    id: `view-color-${index}`,
    propertyId: rule.propertyId,
    filter: { propertyId: rule.propertyId, operator: rule.operator, value: rule.value },
    color: rule.color,
    target: rule.target === "cell" ? "cell" : "row",
  }));

  const columnIds = properties.map(property => property.id);
  const onLayoutChange = (next: ColumnLayout) => setViewConfig(layoutPatch(next, columnIds, primary?.id));

  // Keep an explicit order local to the view. A subset operation (a group
  // or filter) trades only those positions and leaves the other rows alone.
  const canArrange = editable && !schemaLockedState && !viewConfig.sorts?.length &&
    !viewSearch.trim() && !rowCursor && !nestSubItems && rows.length <= 10_000;
  const onReorderRows = canArrange ? (ids: string[]) => {
    const itemOrder = replaceVisibleOrder(rows.map(row => row.id), savedOrder, ids);
    if (itemOrder) setViewConfig({ itemOrder });
  } : undefined;

  const applyMove = (move: SavedMove) => {
    confirmMove(move);
    setExtraRows(current => current.length ? current.map(row => movedRow(row, move)) : current);
    setPeek(current => current && movedRow(current, move));
  };

  const moveCard = async (drop: BoardDrop) => {
    if (!activeView || !editable || activeView.type !== "BOARD") return false;
    const before = viewConfig.itemOrder ?? [];
    const after = canArrange && drop.placed
      ? replaceVisibleOrder(rows.map(row => row.id), before, drop.placed) : undefined;
    const change: BoardChange = {
      rowId: drop.rowId, fields: drop.fields,
      ...(after && !sameIds(before, after) ? { order: { before, after } } : {}),
    };
    if (!change.order && !change.fields.length) return false;
    const send = async (action: BoardChange) => {
      const result = await trackRowWrite(moveBoardCardAction(databasePageId, activeView.id, action, "client"));
      if ("error" in result) {
        toast.error(result.error);
        router.refresh();
        return false;
      }
      applyMove({ ...action, viewId: activeView.id });
      return true;
    };
    const saved = send(change);
    pushPending({
      label: locale.startsWith("zh") ? "移动卡片" : "Move card",
      saved,
      undo: () => send(reverseBoardMove(change)),
      redo: () => send(change),
    });
    return saved;
  };

  const reschedule = async (rowId: string, changes: DateEdit[]) => {
    if (!editable) return false;
    const send = async (edits: DateEdit[]) => {
      const result = await trackRowWrite(rescheduleRowAction(databasePageId, rowId, edits, "client"));
      if ("error" in result) {
        toast.error(result.error);
        router.refresh();
        return false;
      }
      applyMove({ rowId, edits });
      return true;
    };
    const saved = send(changes);
    pushPending({
      label: locale.startsWith("zh") ? "更改日期" : "Change date",
      saved,
      undo: () => send(undoSchedule(changes)),
      redo: () => send(changes),
    });
    return saved;
  };

  const onLinkDatabase = (property: DBProperty, targetDatabaseId: string) => {
    const previous = normalizeRelationConfig(property.config);
    runAction(
      async () => {
        if (previous.inversePropertyId && previous.targetDatabaseId !== targetDatabaseId) {
          // Changing the target invalidates the old reciprocal column. Clear
          // the pair first so the old target property keeps no stale backlink.
          const cleared = await setRelationTwoWayAction(property.id, false);
          if ("error" in cleared) return cleared;
        }
        return updatePropertyAction(property.id, {
          config: {
            ...(property.config ?? {}),
            targetDatabaseId,
            inversePropertyId:
              previous.targetDatabaseId === targetDatabaseId
                ? previous.inversePropertyId
                : null,
          },
        });
      },
      {
        success: t(locale, "relationLinked"),
        onSuccess: () => router.refresh(),
      },
    );
  };

  const onSetRelationMulti = (property: DBProperty, multi: boolean) => {
    const config = normalizeRelationConfig(property.config);
    runAction(
      () => updatePropertyAction(property.id, { config: { ...config, multi } }),
      { onSuccess: () => router.refresh() },
    );
  };

  const onToggleTwoWay = (property: DBProperty, enabled: boolean) => {
    runAction(() => setRelationTwoWayAction(property.id, enabled), {
      success: t(locale, enabled ? "twoWayEnabled" : "twoWayDisabled"),
      onSuccess: () => router.refresh(),
    });
  };

  const onConfigureRollup = (
    property: DBProperty,
    config: Record<string, unknown>,
  ) =>
    startTransition(async () => {
      await updatePropertyAction(property.id, {
        config: { ...(property.config ?? {}), ...config },
      });
      toast.success(t(locale, "rollupConfigured"));
      router.refresh();
    });

  const onRunButton = (row: DBRow, property: DBProperty) => {
    const config = (property.config ?? {}) as {
      targetPropertyId?: string;
      value?: unknown;
    };
    if (!config.targetPropertyId) {
      toast.error(t(locale, "configureButtonFirst"));
      return;
    }
    startTransition(async () => {
      const result = await trackRowWrite(setPropertyValueAction(
        row.id,
        config.targetPropertyId as string,
        config.value ?? { checked: true },
      ));

      if ("ok" in result) {
        notifyRowChanges([row.id]);
        toast.success(t(locale, "done"));
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  };

  const {runMany,busy:fillBusy} = useAutofill(workspaceId,locale,(propertyId,change)=>{
    const patch=(row:DBRow)=>{
      if (row.id!==change.rowId)return row;
      const propertyValues=row.propertyValues.filter(cell=>cell.propertyId!==propertyId);
      if(change.after!==null)propertyValues.push({propertyId,value:change.after});
      return {...row,propertyValues,...(primary?.id===propertyId?{title:(change.after as {text:string}).text}:{})};
    };
    setExtraRows(current=>current.length?current.map(patch):current);
    setPeek(current=>current && patch(current));
    notifyRowChanges([change.rowId]);
  });
  const onRunAi = async (row: DBRow, property: DBProperty) => {
    if (!fieldPrompt(property)) {
      if (editable && !schemaLockedState && !lockedPropertyIds?.includes(property.id)) {
        setOptionsEditor(property);
      }
      toast.info(locale.startsWith("zh")?"请先为这列设置提示词。":"Add instructions for this property first.");
      return;
    }
    await runMany(databasePageId,autofillOptions([row],new Set(),property,primary?.id).view);
  };

  const onConfigureButton = (property: DBProperty, targetName: string, value: string) => {
    const target = properties.find(
      (candidate) => candidate.name.toLowerCase() === targetName.trim().toLowerCase(),
    );
    if (!target) {
      toast.error(`${t(locale, "noPropertyNamed")} "${targetName}"`);
      return;
    }
    let json: Record<string, unknown> = { text: value };
    if (target.type === "STATUS" || target.type === "SELECT") {
      const option = target.config?.options?.find(
        (candidate) => candidate.name.toLowerCase() === value.trim().toLowerCase(),
      );
      if (!option) {
        toast.error(`${t(locale, "noOptionNamed")} "${value}"`);
        return;
      }
      json = { optionId: option.id };
    } else if (target.type === "CHECKBOX") {
      json = { checked: ["true", "yes", "1", "x"].includes(value.trim().toLowerCase()) };
    } else if (target.type === "NUMBER") {
      json = { number: Number(value) };
    } else if (target.type === "DATE") {
      json = { start: value };
    }
    startTransition(async () => {
      await updatePropertyAction(property.id, {
        config: { ...(property.config ?? {}), targetPropertyId: target.id, value: json },
      });
      toast.success(t(locale, "buttonConfigured"));
      router.refresh();
    });
  };

  const headerConfig = {
    databases,
    relations: properties
      .filter((p) => p.type === "RELATION")
      .map((p) => ({ id: p.id, name: p.name })),
    relationData,
    onLinkDatabase,
    onConfigureRollup,
    onSetRelationMulti,
    onToggleTwoWay,
  };

  /** Related rows for a relation property, for the relation picker. */
  const relationOptionsFor = (propertyId: string) =>
    relationData[propertyId]?.options ?? [];

  // fix04 — the `@/lib/relation-pairs` world for this database, built from the
  // rows and the related rows the query resolved. Feeds the two-way write plan
  // (`linkRows`/`unlinkRows`), the reciprocal display (`symmetricPairs`) and the
  // rollup cell (`computeRollup`).
  const relationState = useMemo(
    () => buildRelationState({ databaseId: databasePageId, properties, rows, relationData }),
    [databasePageId, properties, rows, relationData],
  );

  /** Reciprocal (stored-on-both-sides) relation edges for the open row. */
  const mutualRelationsFor = (rowId: string): number => {
    let total = 0;
    for (const [propertyId, entry] of Object.entries(relationState.pairs)) {
      const property = properties.find((candidate) => candidate.id === propertyId);
      if (property?.type !== "RELATION") continue;
      total += mutualRelationCount(relationState.state, entry.pairId, rowId);
    }
    return total;
  };

  const { valueFor, computedFor: readComputed } = rowValueReaders(properties, relationData, relationState);
  const computedFor = (row: DBRow, property: DBProperty) => isDependencyColumn(property.id)
    ? dependencySummary(row.id)
    : readComputed(row, property);

  const setValue = (rowId: string, propertyId: string, value: unknown) => {
    // The server owns relation propagation now: a RELATION write validates the
    // target ids and updates the configured reciprocal cell in the same
    // transaction. Sending the source write once avoids a double reciprocal
    // write from the old client-side planner.
    const previous = rows
      .find((row) => row.id === rowId)
      ?.propertyValues.find((entry) => entry.propertyId === propertyId)?.value;
    const field = properties.find(p => p.id === propertyId);
    if (field?.type === "PLACE") {
      void editSelection(field, [{ rowId, before: previous ?? null, after: value }]);
      return;
    }
    const commit = async (next: unknown) => {
      const result = await setPropertyValueAction(rowId,propertyId,next);
      if ("error" in result) return result;
      const patch = (item: DBRow) => updateLoadedCell(item,rowId,propertyId,next);
      setExtraRows(before => before.length ? before.map(patch) : before);
      setPeek(before => before && patch(before));
      notifyRowChanges([rowId]);
      router.refresh();
      return result;
    };
    const replay = async (next: unknown) => {
      const result = await trackRowWrite(commit(next));
      if ("error" in result) toast.error(result.error);
    };
    runAction(() => trackRowWrite(commit(value)), {
      onSuccess: () => {
        if (JSON.stringify(previous) !== JSON.stringify(value)) {
          savedRow({rowId,propertyId,databaseId:databasePageId});
          pushGlobal({
            id: crypto.randomUUID(),
            label: `Edit ${properties.find((property) => property.id === propertyId)?.name ?? "property"}`,
            apply: (state) => state,
            invert: (state) => state,
            coalesceKey: `${rowId}:${propertyId}`,
            at: Date.now(),
            onUndo: () => replay(previous ?? null),
            onRedo: () => replay(value),
          });
        }
      },
    });
  };

  /** Append the next keyset window of rows without discarding loaded rows. */
  const loadWindow = useCallback(async (mode: "next" | "scan") => {
    if (!rowCursor || readingWindow.current) return;
    readingWindow.current = true;
    setLoadingMoreRows(true);
    setFailedWindow(null);
    try {
      const page = await loadMoreDatabaseRowsAction(databasePageId, rowCursor, mode);
      if ("error" in page) {
        setFailedWindow(rowCursor);
        toast.error(page.error);
        return;
      }
      const nextRows = page.rows;
      const main = rowsSurface.current?.closest<HTMLElement>(".workspace-main, main");
      if (main && activeView?.type === "TABLE") {
        appendOrigin.current = { main, top: main.scrollTop, height: main.scrollHeight };
      }
      const boundary = nextRows.at(-1) ?? initialRows.at(-1);
      if (boundary) setThrough({ id: boundary.id, position: boundary.position });
      setExtraRows((previous) => {
        const seen = new Set(previous.map((row) => row.id));
        return [...previous, ...nextRows.filter((row) => !seen.has(row.id))];
      });
      setExtraDependencyEdges((previous) => {
        const seen = new Set(previous.map((edge) => `${edge.from}\u0000${edge.to}`));
        return [
          ...previous,
          ...page.dependencies
            .map((edge) => ({ from: edge.blockerId, to: edge.blockedId }))
            .filter((edge) => !seen.has(`${edge.from}\u0000${edge.to}`)),
        ];
      });
      setRowCursor(page.nextRowCursor);
    } finally {
      readingWindow.current = false;
      setLoadingMoreRows(false);
    }
  }, [activeView?.type, databasePageId, initialRows, rowCursor]);
  const loadMoreRows = () => void loadWindow("next");
  const layoutType = activeView?.type ?? "TABLE";
  const scanByDefault = needsAllRows(layoutType, viewConfig, "", nestSubItems);
  const fill = scanByDefault || needsAllRows(layoutType, viewConfig, viewSearch, nestSubItems);
  const incomplete = !!rowCursor && fill;
  useEffect(() => {
    if (!incomplete || loadingMoreRows || failedWindow === rowCursor) return;
    // Debounce a new search, not a board, calendar or saved filter. Yield
    // between keyset windows so navigation can cancel the remaining scan.
    const delay = !scanByDefault && !through ? 145 : 0;
    const timer = window.setTimeout(() => void loadWindow("scan"), delay);
    return () => window.clearTimeout(timer);
  }, [failedWindow, incomplete, loadWindow, loadingMoreRows, rowCursor, scanByDefault, through]);

  // Body, fields and time variables must share one server-side transaction.
  // Resolve the actual row for the peek even when it belongs to a later window.
  const prefillFromTemplate = async (template: ViewTemplate) => {
    const result = await trackRowWrite(createRowFromTemplateAction(databasePageId, template.id));
    if ("error" in result) { toast.error(result.error); return; }
    savedRow({ rowId:result.id, databaseId:databasePageId, created:true });
    notifyRowChanges([result.id], databasePageId);
    try {
      const refreshed = await refreshDatabaseRowsAction(databasePageId,[result.id]);
      if ("ok" in refreshed && refreshed.rows[0]) openPeek(refreshed.rows[0]);
      else router.push("/w/" + workspaceSlug + "/" + result.id);
    } catch { router.push("/w/" + workspaceSlug + "/" + result.id); }
    router.refresh();
  };

  /** Create a row from a chosen template ("New from template"). */
  const addRowFromTemplate = (template: ViewTemplate) =>
    startTransition(() => prefillFromTemplate(template));

  const addRow = (blank = false, group?: Parameters<typeof createRowAction>[2]) =>
    startTransition(async () => {
      setViewSearch("");
      // R31.13 — when a default template is exposed, a plain new row starts
      // from it; otherwise this is the blank row it has always been.
      if (!blank && defaultTemplate) {
        await prefillFromTemplate(defaultTemplate);
        return;
      }
      const created = await trackRowWrite(createRowAction(databasePageId, "", group));
      if (!("ok" in created)) {
        toast.error(created.error);
        return;
      }
      savedRow({rowId:created.id,databaseId:databasePageId,created:true});
      notifyRowChanges([created.id], databasePageId);
      if (rowCursor) openPeek({ id: created.id, title: "Untitled", icon: null, propertyValues: [] });
      else setNewRowId(created.id);
      router.refresh();
    });

  /**
   * Submit a FORM view through the atomic server action.
   *
   * `FormView` has already run the same validation for immediate feedback; the
   * action re-reads the stored schema and re-validates against the live
   * database before creating the row and every cell in one transaction. The
   * returned result lets the form keep its success state off until the write
   * really committed.
   */
  const submitForm = async (values: { propertyId: string; value: unknown }[]) => {
    const answers = Object.fromEntries(
      values.map((cell) => [cell.propertyId, cell.value]),
    );
    if (!activeView) return { error: t(locale, "dbNoViews") };
    const result = await trackRowWrite(submitFormAction(activeView.id, answers));
    if ("error" in result) {
      toast.error(result.error);
      return { error: result.error };
    }
    savedRow({rowId:result.id,databaseId:databasePageId,created:true});
    notifyRowChanges([result.id], databasePageId);
    toast.success(t(locale, "done"));
    router.refresh();
    return { ok: true as const };
  };

  const onSaveTemplate = (row: DBRow) =>
    startTransition(async () => {
      const result = await saveRowAsTemplateAction(
        databasePageId,
        row.id,
        row.title || "Template",
      );

      if ("ok" in result) {
        toast.success(t(locale, "savedAsTemplate"));
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });

  const onEditFormula = (property: DBProperty, expression: string) => {
    startTransition(async () => {
      await updatePropertyAction(property.id, {
        config: { ...(property.config ?? {}), expression },
      });
      toast.success(t(locale, "formulaSaved"));
      router.refresh();
    });
  };

  /** NUMBER/DATE display format (percent, currency, friendly date). */
  const onSetFormat = (property: DBProperty, format: string, currency?: string) => {
    setEditingProperty(null);
    startTransition(async () => {
      await updatePropertyAction(property.id, {
        config: { ...(property.config ?? {}), format, ...(currency ? { currency } : {}) },
      });
      router.refresh();
    });
  };

  // A drag in the table and a drag in Property visibility edit the same
  // view layout, preserving the shared schema order used by other views.
  const onReorderProperty = (fromId: string, toId: string) => {
    if (!editable || schemaLockedState || fromId === toId || fromId === primary?.id ||
        isDependencyColumn(fromId) || isDependencyColumn(toId)) return;
    onLayoutChange(reorderColumns(layout, fromId, toId));
  };

  // One dialog hosts the text prompts we used to route through window.prompt
  // (button/rollup config, formula, view rename). The destructive property and
  // row deletions are ConfirmDialogs instead (see the render below).
  const [promptState, setPromptState] = useState<
    | { kind: "button"; property: DBProperty }
    | { kind: "formula"; property: DBProperty }
    | { kind: "renameView"; view: DBView }
    | null
  >(null);

  /**
   * Ask for confirmation before a row is trashed: the actual delete runs only
   * after the `ConfirmDialog` is confirmed, so a stray click can never lose a
   * row. The prop `removeRow` the renderers call keeps its exact signature.
   */
  const removeRow = (rowId: string) => setRowToDelete(rowId);

  /**
   * Record a trashed row (or a batch of them) as one reversible global step.
   * The inverse restores every id; redo trashes them again. The successful
   * subset is captured, so a partially failed batch only advertises what can
   * really be restored.
   */
  const recordRowsTrashed = (label: string, ids: readonly string[]) => {
    if (ids.length === 0) return;
    pushGlobal(
      bulkEffectCommand<Record<string, unknown>>({
        id: crypto.randomUUID(),
        label,
        rowIds: ids,
        at: Date.now(),
        undo: async (rowIds) => {
          for (const id of rowIds) await trackRowWrite(restorePageAction(id));
          notifyRowChanges(rowIds, databasePageId);
          router.refresh();
        },
        redo: async (rowIds) => {
          for (const id of rowIds) await trackRowWrite(deleteRowAction(id));
          notifyRowChanges(rowIds, databasePageId);
          router.refresh();
        },
      }),
    );
  };

  /** The confirmed half of `removeRow`: trash the row and refresh. */
  const confirmRemoveRow = (rowId: string) =>
    startTransition(async () => {
      const result = await trackRowWrite(deleteRowAction(rowId));
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      const title = rowsById.get(rowId)?.title || t(locale, "untitled");
      notifyRowChanges([rowId], databasePageId);
      recordRowsTrashed(`${t(locale, "deleteRow")}: ${title}`, [rowId]);
      setSelectedRowIds((current) => current.filter((id) => id !== rowId));
      toast.success(t(locale, "dbRowTrashed"));
      router.refresh();
    });

  const editSelection = async (field:DBProperty, changes:CellDelta[]) => {
    const send = async (edits:CellDelta[]) => {
      const result = await trackRowWrite(editSelectedCellsAction(databasePageId,field.id,edits));
      if ("error" in result) {
        toast.error(result.error);
        router.refresh();
        return false;
      }
      const byRow=new Map(edits.map(item=>[item.rowId,item]));
      const patch=(row:DBRow) => {
        const item=byRow.get(row.id);
        if (!item) return row;
        const propertyValues=row.propertyValues.filter(cell=>cell.propertyId!==field.id);
        if(item.after!==null) propertyValues.push({propertyId:field.id,value:item.after});
        const title=primary?.id===field.id ? (item.after as {text:string}).text : row.title;
        return {...row,propertyValues,title};
      };
      setExtraRows(current=>current.length ? current.map(patch) : current);
      setPeek(current=>current && patch(current));
      notifyRowChanges(edits.map(item=>item.rowId));
      router.refresh();
      return true;
    };
    if(!await send(changes))return false;
    for(const {rowId} of changes)savedRow({rowId,propertyId:field.id,databaseId:databasePageId});
    pushGlobal({
      id:crypto.randomUUID(),label:(locale.startsWith("zh")?"编辑属性 ":"Edit ")+field.name+" ("+changes.length+")",
      apply:state=>state,invert:state=>state,at:Date.now(),
      onUndo:async()=>{await send(invertCellChanges(changes));},
      onRedo:async()=>{await send(changes);},
    });
    return true;
  };

  /** Bulk trash for the table selection: one history entry for the batch. */
  const confirmRemoveSelectedRows = () =>
    startTransition(async () => {
      const ids = selectedRowIds.slice();
      if (ids.length === 0) {
        setBulkDeleteOpen(false);
        return;
      }
      const deleted: string[] = [];
      let failure: string | null = null;
      for (const id of ids) {
        const result = await trackRowWrite(deleteRowAction(id));
        if ("error" in result) {
          failure ??= result.error;
          continue;
        }
        deleted.push(id);
      }
      setBulkDeleteOpen(false);
      setSelectedRowIds((current) => current.filter((id) => !deleted.includes(id)));
      if (deleted.length > 0) {
        notifyRowChanges(deleted, databasePageId);
        recordRowsTrashed(
          `${t(locale, "deleteRow")} (${deleted.length})`,
          deleted,
        );
        toast.success(t(locale, "dbRowTrashed"));
      }
      if (failure) toast.error(failure);
      router.refresh();
    });

  const changeRowArtwork = (row: DBRow, key: "icon" | "coverUrl", value: string | null) => {
    if (!editable || row.locked) return;
    const previous = row[key] ?? null;
    const saveArtwork = async (next: string | null) => {
      const patch = { [key]: next };
      const result = await trackRowWrite(updatePageAction(row.id, patch));
      if ("error" in result) {
        toast.error(result.error);
        return false;
      }
      setExtraRows(items => items.map(item => item.id === row.id ? { ...item, ...patch } : item));
      setPeek(item => item?.id === row.id ? { ...item, ...patch } : item);
      notifyRowChanges([row.id]);
      router.refresh();
      return true;
    };
    startTransition(async () => {
      if (!(await saveArtwork(value))) return;
      pushGlobal({
        id: crypto.randomUUID(),
        label: key === "icon" ? "Change page icon" : "Change page cover",
        apply: state => state,
        invert: state => state,
        at: Date.now(),
        onUndo: async () => { await saveArtwork(previous); },
        onRedo: async () => { await saveArtwork(value); },
      });
    });
  };

  const setPrimary = (row: DBRow, text: string) => {
    const title = text.trim().slice(0, 500) || "Untitled";
    if (title === row.title) return;
    startTransition(async () => {
      const updated = await trackRowWrite(updatePageAction(row.id, { title }));
      if ("error" in updated) {
        toast.error(updated.error);
        return;
      }
      savedRow({rowId:row.id,databaseId:databasePageId,propertyId:primary?.id});
      setExtraRows(items => items.map(item => item.id === row.id ? { ...item, title } : item));
      setPeek(current => current?.id === row.id ? { ...current, title } : current);
      notifyRowChanges([row.id]);
      router.refresh();
    });
  };

  const addView = (type: ViewTypeName, label: string, filter?: ChartFilter) => {
    startTransition(async () => {
      const result = filter && activeView
        ? await createViewAction(databasePageId, type, label, {viewId: activeView.id, filter})
        : await createViewAction(databasePageId, type, label);
      if ("error" in result) { toast.error(result.error); return; }
      selectView(result.id);
      if (!filter) {
        nameNewView(result.id);
        tabs.setSettingsOpen(true);
      } else toast.success(`${label} ${t(locale, "viewAddedSuffix")}`);
      router.refresh();
    });
  };

  /** Copy a view: same type and configuration, its own tab. */
  const duplicateView = (view: DBView) =>
    startTransition(async () => {
      const result = await duplicateViewAction(view.id);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      selectView(result.id);
      toast.success(t(locale, "dbViewDuplicated"));
      router.refresh();
    });

  /**
   * Duplicate the whole database (properties, views and rows) into a new page
   * under the same parent, then open it.
   */
  const duplicateDatabase = () =>
    startTransition(async () => {
      const result = await duplicateDatabaseAction(databasePageId);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success(t(locale, "copiedWord"));
      router.push(`/w/${workspaceSlug}/${result.id}`);
    });

  /** Convert the view between types without touching its configuration. */
  const changeViewType = (view: DBView, type: ViewTypeName) =>
    startTransition(async () => {
      const result = await trackRowWrite(updateViewAction(view.id, { type }));
      if ("error" in result) toast.error(result.error);
      else notifyViewChange(view.id);
      router.refresh();
    });

  const renameView = (view: DBView, name: string) =>
    startTransition(async () => {
      const result = await updateViewAction(view.id, { name });
      if ("error" in result) toast.error(result.error);
      else toast.success(t(locale, "renamed"));
      router.refresh();
    });

  /**
   * R89.24 — flip the database schema lock through `toggleSchemaLockAction`.
   * Optimistic: the toolbar flips before the round-trip; a refused write (a
   * member unlocking a locked database is owner-only server-side) reverts to the
   * previous value and surfaces the action's error. The server is the authority
   * — this handler only decides what the control *shows*.
   */
  const toggleSchemaLock = () =>
    startTransition(async () => {
      const previous = schemaLockedState;
      const next = !previous;
      setSchemaLockedState(next);
      setLockPending(true);
      try {
        const result = await toggleSchemaLockAction(databasePageId, next);
        if ("error" in result) {
          setSchemaLockedState(previous);
          toast.error(result.error);
          return;
        }
        setSchemaLockedState(result.schemaLocked);
        toast.success(describeLock({ locked: result.schemaLocked }));
        router.refresh();
      } finally {
        setLockPending(false);
      }
    });

  /** Soft-deleted rows of this database, for the restore panel. */
  const loadDeletedRows = () =>
    startTransition(async () => {
      const result = await listDeletedRowsAction(databasePageId);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setDeletedRows(result.rows);
    });

  const importCsv = (text: string) =>
    startTransition(async () => {
      const result = await importCsvAction(databasePageId, text);
      if ("ok" in result) {
        toast.success(
          `${t(locale, "importedPrefix")} ${result.created} ${t(locale, "rowsUnit")}`,
        );
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });

  const restoreRow = (rowId: string) =>
    startTransition(async () => {
      const result = await trackRowWrite(restorePageAction(rowId));
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      // Restoring is invertible too: undo trashes the row again.
      notifyRowChanges([rowId], databasePageId);
      pushGlobal(
        bulkEffectCommand<Record<string, unknown>>({
          id: crypto.randomUUID(),
          label: t(locale, "restore"),
          rowIds: [rowId],
          at: Date.now(),
          undo: async (rowIds) => {
            for (const id of rowIds) await trackRowWrite(deleteRowAction(id));
            notifyRowChanges(rowIds, databasePageId);
            router.refresh();
          },
          redo: async (rowIds) => {
            for (const id of rowIds) await trackRowWrite(restorePageAction(id));
            notifyRowChanges(rowIds, databasePageId);
            router.refresh();
          },
        }),
      );
      toast.success(t(locale, "dbRowRestored"));
      const list = await listDeletedRowsAction(databasePageId);
      setDeletedRows("error" in list ? [] : list.rows);
      router.refresh();
    });

  if (!activeView) {
    return (
      <EmptyState
        variant="compact"
        icon={<Inbox className="h-4 w-4" />}
        title={t(locale, "dbNoViews")}
      />
    );
  }

  const changeSchedule = (patch: ScheduleConfig) => setViewConfig({
    schedule: { ...(pendingConfig.current.get(activeView.id) ?? viewConfig).schedule, ...patch },
  });
  const newDate = () => startTransition(async () => {
    const result = await createPropertyAction(databasePageId, locale.startsWith("zh") ? "日期" : "Date", "DATE");
    if ("error" in result) { toast.error(result.error); return; }
    changeSchedule({ propertyId: result.id });
    router.refresh();
  });
  const scheduleProps = {
    toolbar: scheduleTools,
    locale, workspaceSlug, properties: viewProperties, rows: viewRows, valueFor, computedFor, colorOf,
    hidden: layout.hidden, schedule: viewConfig.schedule, loading,
    onReschedule: editable ? reschedule : undefined,
    onScheduleChange: editable && !schemaLockedState ? changeSchedule : undefined,
    onAddDate: editable && !schemaLockedState ? newDate : undefined,
    onAddDay: editable && !viewSearch.trim() ? (propertyId: string, day: string) => addRow(true, {propertyId, day}) : undefined,
  };
  return (
    <div className="database-content" data-source-id={databasePageId} data-active-view-id={activeView.id} data-view={activeView.type} data-vertical={viewConfig.verticalLines}>
      {/* Database description (R89.21): intro text above the view. Editors get
          an inline field; everyone else sees the stored text, and an empty
          description renders nothing. */}
      {editable ? (
        <DatabaseDescription key={activeView.id} viewId={activeView.id} text={viewDescription}
          locale={locale} save={saveDescription}/>
      ) : (
        viewDescription !== "" && (
          <p className="mb-3 whitespace-pre-wrap px-1 text-sm text-muted">
            {viewDescription}
          </p>
        )
      )}

      <div className="db-controls">
        {sourceSwitcher}
        <DatabaseViewTabs
          sourcePicker={sourcePicker}
          databasePageId={databasePageId}
          views={tabs.ordered}
          displayKey={"latent:view-display:" + viewerId + ":" + databasePageId}
          activeView={activeView}
          editable={editable && !schemaLockedState}
          locale={locale}
          rowCount={activeView.type === "FORM" ? activeView.responseCount || 0 : viewRows.length}
          onSelect={selectView}
          onRename={() => { focusViewName(true); tabs.setSettingsOpen(true); }}
          onDuplicate={duplicateView}
          onCopy={tabs.copy}
          onRemove={tabs.setRemoving}
          onEdit={() => tabs.setSettingsOpen(true)}
          onReorder={tabs.reorder}
          onAdd={addView}
        />

        {(activeView.type === "TIMELINE" || activeView.type === "CALENDAR") &&
          <div className="db-schedule-slot" ref={setScheduleTools} />}
        <DatabaseViewToolbar
          databasePageId={databasePageId}
          activeView={activeView}
          onChangeType={changeViewType}
          onCopy={tabs.copy}
          onRename={renameView}
          open={tabs.settingsOpen && (!newViewId || newViewId === activeView.id)}
          railRef={viewRail}
          newView={activeView.id === newViewId}
          nameFocus={nameFocus}
          onOpenChange={open => {
            if (!open) { nameNewView(undefined); focusViewName(false); }
            tabs.setSettingsOpen(open);
          }}
          query={viewSearch}
          onQuery={term => { setViewSearch(term); setSelectedRowIds([]); }}
          matches={viewRows.length}
          moreRows={incomplete}
          scanFailed={incomplete && failedWindow === rowCursor}
          inline={!!inlineKey}
          retryScan={() => void loadWindow("scan")}
          source={{
            add:showNewProperty, configure:setOptionsEditor, duplicate:duplicateProperty,
            remove:setPropertyToDelete, rename:renameProperty, templates, nest:nestSubItems,
            toggleNest:()=>setNestSubItems(value=>!value), locked:lockedPropertyIds,
            archive:()=>deletedRows===null ? loadDeletedRows() : setDeletedRows(null),
          }}
          locale={locale}
          properties={properties}
          config={viewConfig}
          editable={editable && !schemaLockedState}
          onChange={setViewConfig}
          layout={layout}
          onLayoutChange={onLayoutChange}
          onFitTable={editable && !schemaLockedState && activeView.type === "TABLE" ? () => {
            const viewport = rowsSurface.current?.querySelector<HTMLElement>(".db-table");
            if (!viewport || !viewport.clientWidth) return;
            onLayoutChange(fitDatabaseTable(layout, viewProperties, displayRows, viewport, computedFor,
              TABLE_ACTION_WIDTH + (hasDependencyEdges ? 170 : 0)));
          } : undefined}
        />
        <DatabaseActions
          form={activeView.type === "FORM"}
          locale={locale}
          editable={editable}
          nestSubItems={nestSubItems}
          onToggleNest={() => setNestSubItems((value) => !value)}
          blockedRowCount={blockedRowCount}
          canToggleLock={lockControl.canToggle && !lockPending}
          lockLabel={describeLock(lockState)}
          schemaLockedState={schemaLockedState}
          showReadOnlyLock={schemaLockedState || (lockedPropertyIds?.length ?? 0) > 0}
          onToggleLock={toggleSchemaLock}
          onAddRow={() => addRow()}
          onAddBlank={() => addRow(true)}
          defaultTemplateName={defaultTemplate?.name ?? null}
          templates={templates}
          templateSettings={{ workspaceId, workspaceSlug, primaryId: primary?.id ?? null, properties }}
          onAddRowFromTemplate={addRowFromTemplate}
          onToggleDeletedRows={() =>
            deletedRows === null ? loadDeletedRows() : setDeletedRows(null)
          }
          onNewProperty={showNewProperty}
          onDuplicateDatabase={duplicateDatabase}
          databasePageId={databasePageId}
          onImportCsv={importCsv}
        />
        {activeView.type === "FORM" && editable && !schemaLockedState &&
          <div className="form-toolbar" ref={setFormToolbar} />}
      </div>

      <div className="db-stage">
      <div className="db-stage-body">
      {/* Bulk row actions: appears only while the table selection is non-empty,
          and records one invertible step for the whole batch. */}
      {editable && activeView.type === "TABLE" && selectedRowIds.length > 0 ? (
        <TableSelection locale={locale} count={selectedRowIds.length}
          onTrash={() => setBulkDeleteOpen(true)} clear={() => setSelectedRowIds([])}>
          <BulkEditor locale={locale} workspaceId={workspaceId} primaryId={primary?.id}
            fields={viewProperties} rows={selectedRowIds.flatMap(id => rowsById.get(id) ?? [])}
            members={members ?? []} relations={relationOptionsFor} onCommit={editSelection}/>
        </TableSelection>
      ) : null}

      {/* Deleted rows: soft-deleted rows of this database, restorable inline. */}
      {deletedRows !== null && (
        <div
          className="mb-3 rounded-lg border border-border bg-surface p-3"
          role="region"
          aria-label={t(locale, "dbDeletedRows")}
        >
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-medium uppercase tracking-wide text-muted">
              {t(locale, "dbDeletedRows")}
            </p>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t(locale, "close")}
              onClick={() => setDeletedRows(null)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          {deletedRows.length === 0 ? (
            <EmptyState
              variant="compact"
              icon={<Inbox className="h-4 w-4" />}
              title={t(locale, "dbNoDeletedRows")}
            />
          ) : (
            <ul className="divide-y divide-border">
              {deletedRows.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between gap-3 py-1.5 text-sm"
                >
                  <span className="truncate">
                    <PageGlyph icon={row.icon} /> {row.title || t(locale, "untitled")}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="text-xs text-muted">
                      {stableTime(row.deletedAt)}
                    </span>
                    <Button
                      variant="subtle"
                      size="xs"
                      onClick={() => restoreRow(row.id)}
                      leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                    >
                      {t(locale, "restore")}
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {viewConfig.breakdown && (
        <div className="db-chart-filter">
          {locale.startsWith("zh") ? "图表明细" : "Drilldown"} · {viewConfig.breakdown.label}
          {editable && !schemaLockedState && <button type="button" className="focus-ring"
            aria-label={locale.startsWith("zh") ? "移除图表筛选" : "Remove drilldown filter"}
            onClick={() => setViewConfig({breakdown:undefined})}><X size={14}/></button>}
        </div>
      )}
      <div ref={rowsSurface} data-row-database={databasePageId} onClickCapture={openRowPeekFromClick}>
      <Suspense fallback={<ViewFallback />}>
      {loading && !viewSupportsLoading(activeView.type) ? (
        /* Views whose renderer has no loading state of its own (calendar,
           timeline, chart, or an unknown type) get a container skeleton sized
           from the view so nothing shifts when the rows land. */
        <Skeleton
          variant="table"
          rows={viewSkeletonCount(activeView.type)}
          cols={Math.min(6, Math.max(2, properties.length))}
        />
      ) : viewConfig.canvas?.kind === "FEED" && activeView.type === "FEED" ? (
        <LazyFeed key={activeView.id + ":" + viewConfig.canvas.limit + ":" + viewSearch}
          rows={viewRows} workspaceSlug={workspaceSlug} locale={locale} config={viewConfig.canvas}
          properties={viewProperties.filter(p => p.id !== primary?.id)} fields={viewConfig.visiblePropertyIds}
          viewerId={viewerId} viewerName={members?.find(m => m.id === viewerId)?.name}
          valueFor={valueFor} computedFor={computedFor} add={editable ? () => addRow() : undefined}
          pending={loadingMoreRows} load={rowCursor && !fill ? loadMoreRows : undefined} />
      ) : viewConfig.canvas && activeView.type === viewConfig.canvas.kind ? (
        <LazyDatabaseCanvas key={activeView.id} config={viewConfig.canvas} rows={viewRows}
          views={views} properties={viewProperties} locale={locale} workspaceSlug={workspaceSlug}
          partial={!!rowCursor} computed={computedFor} open={openPeek} select={selectView}
          save={editable && !schemaLockedState ? canvas => setViewConfig({ canvas }) : undefined} />
      ) : activeView.type === "BOARD" ? (
        <BoardView
          key={activeView.id}
          locale={locale}
          workspaceSlug={workspaceSlug}
          workspaceId={workspaceId}
          properties={viewProperties}
          config={viewConfig}
          hidden={layout.hidden}
          relationOptionsFor={relationOptionsFor}
          onChange={editable && !schemaLockedState ? setViewConfig : undefined}
          manual={canArrange}
          onMove={editable ? moveCard : undefined}
          rows={viewRows}
          colorOf={colorOf}
          groupBy={viewConfig.groupByPropertyId ??
            properties.find(p => p.type === "STATUS" || p.type === "SELECT")?.id ??
            properties.find(p => p.type === "MULTI_SELECT")?.id ?? null}
          primary={primary}
          valueFor={valueFor}
          setValue={setValue}
          computedFor={computedFor}
          peopleOptions={members ?? []}
          editable={editable}
          laneBy={boardLaneBy}
          wipLimits={boardWipLimits}
          visibleGroups={boardVisibleGroups}
          aggregationPropertyId={boardAggregationPropertyId}
          creating={changing}
          onAddToColumn={editable && !viewSearch.trim() ? group => addRow(true, group) : undefined}
          loading={loading}
          onAddRow={editable ? () => addRow() : undefined}
        />
      ) : activeView.type === "LIST" || activeView.type === "GALLERY" ? (
        <ViewGroups key={activeView.id} config={viewConfig} properties={properties} locale={locale}
          rows={activeView.type === "LIST" ? displayRows : viewRows} loading={loading}
          create={editable && !viewSearch.trim() ? group => addRow(!!group, group) : undefined}>
          {(items, add) => activeView.type === "LIST" ? (
            <ListView
              locale={locale} workspaceSlug={workspaceSlug} properties={viewProperties}
              rows={items} valueFor={valueFor} computedFor={computedFor} colorOf={colorOf}
              editable={editable} hidden={layout.hidden} {...viewConfig.list}
              onReorderRows={onReorderRows} loading={loading} onAddRow={add}
            />
          ) : (
            <GalleryView
              gallery={viewConfig.gallery}
              onGalleryChange={editable && !schemaLockedState ? patch => {
                const next = { ...viewConfig.gallery, ...patch };
                if (patch.order) {
                  next.order = replaceVisibleOrder(rows.map(row => row.id), savedOrder, patch.order);
                  if (!next.order) return;
                }
                setViewConfig({ gallery: next });
              } : undefined}
              manualOrder={canArrange} hidden={layout.hidden}
              locale={locale} workspaceSlug={workspaceSlug} properties={viewProperties}
              rows={items} primary={primary} valueFor={valueFor} computedFor={computedFor}
              cardSize={galleryCardSize} previewPropertyId={galleryPreviewPropertyId}
              loading={loading} onAddRow={add}
            />
          )}
        </ViewGroups>
      ) : activeView.type === "CALENDAR" ? (
        <LazyCalendarView key={activeView.id} {...scheduleProps} />
      ) : activeView.type === "TIMELINE" ? (
        <LazyTimelineView
          key={activeView.id} {...scheduleProps}
          config={viewConfig}
          addInGroup={editable && !viewSearch.trim() ? group => addRow(true, group) : undefined}
          onReorderRows={viewConfig.groupByPropertyId ? undefined : onReorderRows}
          onAddRow={editable && !viewSearch.trim() ? () => addRow() : undefined}
          onReorderProperty={editable && !schemaLockedState ? onReorderProperty : undefined}
          footer={viewConfig.footer}
          onFooterChange={editable && !schemaLockedState ? footer => setViewConfig({footer}) : undefined}
          edges={toTimelineEdges(allDependencyEdges)}
          editable={editable}
        />
      ) : activeView.type === "MAP" ? (
        <LazyMapView key={activeView.id + (viewConfig.placePropertyId || "")}
          rows={viewRows} properties={properties} placePropertyId={viewConfig.placePropertyId}
          filterKey={JSON.stringify([viewSearch,viewConfig.filters,viewConfig.sorts])}
          locale={locale} onOpen={openPeek} onEdit={editable ? editSelection : undefined}
          onCreateField={editable && !schemaLockedState ? () => changeViewType(activeView, "MAP") : undefined} />
      ) : activeView.type === "CHART" ? (
        <LazyChartView key={activeView.id} viewId={activeView.id}
          locale={locale} properties={viewProperties} title={activeView.name} databaseId={databasePageId}
          options={viewConfig.chart} computedFor={computedFor} onOpenRow={openPeek}
          onOptions={editable && !schemaLockedState ? chart => setViewConfig({chart}) : undefined}
          onSettings={editable && !schemaLockedState ? () => tabs.setSettingsOpen(true) : undefined}
          onSave={editable && !schemaLockedState && !viewSearch.trim() && !viewConfig.breakdown ?
            filter => addView("TABLE", filter.label, filter) : undefined}
          rows={viewRows}
          groupByPropertyId={viewConfig.groupByPropertyId}
          chartType={chartType}
          aggregateFn={chartAggregate}
        />
      ) : activeView.type === "FORM" ? (
        editable && !schemaLockedState ? <FormBuilder
          key={activeView.id} toolbar={formToolbar} canShare={canShare} locale={locale}
          workspaceId={workspaceId} workspaceSlug={workspaceSlug} databaseId={databasePageId}
          properties={properties} config={formConfig} viewId={activeView.id} defaultTitle={activeView.name}
          responseCount={activeView.responseCount ?? 0}
          responses={rows.filter(r => r.formResponse?.viewId === activeView.id)}
          loadMore={rowCursor ? loadMoreRows : undefined} pending={loadingMoreRows} onOpen={openPeek}
          onOptions={setOptionsEditor}
          onSave={form => setViewConfig({ form })}
          onStored={() => {
            pendingConfig.current.delete(activeView.id);
            setOptimisticViews(new Map(pendingConfig.current));
          }}
          render={(schema, preview) => <LazyFormView
            key={activeView.id + (preview ? "-preview" : "-fill")} locale={locale} properties={properties}
            members={members} viewerId={viewerId} workspaceId={workspaceId} config={schema}
            preview={preview} onSubmit={preview ? undefined : submitForm} loading={loading}
          />}
        /> : <LazyFormView key={activeView.id} locale={locale} properties={properties}
          config={formConfig} members={members} viewerId={viewerId} workspaceId={workspaceId}
          onSubmit={editable ? submitForm : undefined} loading={loading} />
      ) : activeView.type === "TABLE" ? (
        <TableView
          key={activeView.id}
          orderRef={tableOrder}
          previewedId={openMode === "side" ? peekId : null}
          onClosePeek={closePeek}
          keepRow={newRowId ?? (peekMounted ? shownPeek?.id : peekId)}
          databaseId={databasePageId}
          onAddToGroup={editable && !viewSearch.trim() ? group=>addRow(true, group) : undefined}
          locale={locale}
          workspaceSlug={workspaceSlug}
          workspaceId={workspaceId}
          properties={tableViewProperties}
          rows={displayRows}
          primary={primary}
          editable={editable}
          config={tableViewConfig}
          valueFor={valueFor}
          setValue={setValue}
          setPrimary={setPrimary}
          removeRow={removeRow}
          onSaveTemplate={onSaveTemplate}
          computedFor={computedFor}
          relationOptionsFor={relationOptionsFor}
          peopleOptions={members ?? []}
          headerConfig={headerConfig}
          onRunButton={onRunButton}
          onConfigureButton={(property) => setOptionsEditor(property)}
          openMode={openMode}
          onOpenPeek={openPeek}
          layout={layout}
          onViewChange={editable && !schemaLockedState ? setViewConfig : undefined}
          onLayoutChange={editable && !schemaLockedState ? onLayoutChange : undefined}
          onResizeColumn={editable && !schemaLockedState
            ? (id, width) => onLayoutChange(setColumnWidth(layout, id, width))
            : undefined}
          schemaLocked={schemaLockedState}
          virtualColumnId={DEPENDENCY_COLUMN_ID}
          onRunAi={onRunAi}
          fillBusy={fillBusy}
          onAutofill={plan=>{void runMany(databasePageId,plan);}}
          colorOf={colorOf}
          onEditFormula={(property) => {
            if (isDependencyColumn(property.id)) return;
            setPromptState({ kind: "formula", property });
          }}
          onSetFormat={onSetFormat}
          onEditOptions={(property) => setOptionsEditor(property)}
          editingProperty={editingProperty}
          setEditingProperty={setEditableProperty}
          onDeleteProperty={(id) => {
            // The virtual dependency column is not a stored property.
            if (isDependencyColumn(id)) return;
            const target = properties.find((property) => property.id === id);
            if (!target) return;
            // A property delete removes every row's values for it: confirm
            // first so a stray click can never lose data.
            setPropertyToDelete(target);
          }}
          onReorderProperty={onReorderProperty}
          onReorderRows={viewConfig.groupByPropertyId ? undefined : onReorderRows}
          rowColorRules={rowColorRules}
          onRenameProperty={renameProperty}
          onDuplicateProperty={duplicateProperty}
          rowHeight={rowHeight}
          loading={loading}
          onAddRow={editable && !viewSearch.trim() ? () => addRow() : undefined}
          onAddProperty={editable && !schemaLockedState ? showNewProperty : undefined}
          addingProperty={addingProperty}
          searchActive={Boolean(viewSearch.trim())}
          searchingTail={incomplete && failedWindow !== rowCursor}
          footer={tableFooter}
          selectedRowIds={selectedRowIds}
          onToggleRow={
            editable
              ? (rowId, range) =>
                  setSelectedRowIds(current => {
                    const ids = new Set(range ?? [rowId]);
                    if (current.includes(rowId)) return current.filter(id => !ids.has(id));
                    return Array.from(new Set([...current, ...ids]));
                  })
              : undefined
          }
          onToggleAllRows={
            editable
              ? (rowIds) =>
                  setSelectedRowIds((current) => {
                    const all = rowIds.length > 0 && rowIds.every((id) => current.includes(id));
                    return all ? [] : [...rowIds];
                  })
              : undefined
          }
        />
      ) : (
        <EmptyState
          variant="compact"
          icon={<Inbox className="h-4 w-4" />}
          title={
            <>
              {t(locale, "dbScaffoldA")} {activeView.name} {t(locale, "dbScaffoldB")}
            </>
          }
        />
      )}
      </Suspense>
      </div>

      </div>
      <div className="db-settings-slot" ref={viewRail} />
      </div>
      <RecordMenu key={"record-menu-" + activeView.id} surface={rowsSurface} rows={rowsById} slug={workspaceSlug}
        locale={locale} open={openPeek} remove={editable ? removeRow : undefined}/>
      {rowCursor && !fill && activeView?.type !== "FORM" && activeView?.type !== "FEED" ? (
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            onClick={loadMoreRows}
            disabled={loadingMoreRows}
            className="focus-ring rounded-control border border-border bg-bg px-3 py-1.5 text-sm text-fg hover:bg-surface-2 disabled:opacity-60"
          >
            {loadingMoreRows ? t(locale, "loading") : t(locale, "loadMore")}
          </button>
        </div>
      ) : null}

      {editable && !schemaLockedState && (
        <NewPropertyPopover
          databasePageId={databasePageId}
          locale={locale}
          names={properties.map(property => property.name)}
          open={addingProperty}
          anchor={propertyAnchor}
          placement={placement}
          onCreated={id => {
            setCreatedColumnId(id);
            const visible = viewConfig.visiblePropertyIds;
            if (placement && layout.order.includes(placement.relativeTo)) {
              const order = layout.order.filter(value => value !== id);
              order.splice(order.indexOf(placement.relativeTo) + (placement.side === "right" ? 1 : 0), 0, id);
              setViewConfig(layoutPatch({ ...layout, order }, order, primary?.id));
            } else if (visible && !visible.includes(id)) setViewConfig({ visiblePropertyIds: [...visible, id] });
            else router.refresh();
          }}
          onClose={() => setAddingProperty(false)}
        />
      )}

      {(peek || peekMounted) && shownPeek !== null && (
        <RecordDiscussionLayout databaseId={databasePageId}>
        <DatabasePeek
          row={shownPeek}
          canShare={canShare}
          centered={openMode === "center"}
          visible={Boolean(peek)}
          locale={locale}
          workspaceSlug={workspaceSlug}
          rowColor={colorOf(shownPeek)}
          entered={Boolean(peek)}
          onExited={() => {
            if (!peek) {
              setPeekMounted(false);
              peekRowRef.current = null;
            }
          }}
          onClose={closePeek}
          onReturnFocus={restoreRowFocus}
          onPrevious={adjacent(-1)}
          onNext={adjacent(1)}
          dependencySummary={dependencySummary(shownPeek.id)}
          blockedByTitles={(dependencyGraph.nodes.get(shownPeek.id)?.blockedBy ?? []).map(
            (id) => rowsById.get(id)?.title ?? id,
          )}
          dependencyEditor={
            editable ? (
              <LazyRowDependencies
                locale={locale}
                databasePageId={databasePageId}
                currentRowId={shownPeek.id}
                rows={rows.map((row) => ({ id: row.id, title: row.title }))}
                edges={allDependencyEdges}
              />
            ) : null
          }
          subItemCount={
            nestSubItems ? subItemChildrenOf(effectiveSubItemRows, shownPeek.id).length : 0
          }
          collapsed={collapsedSubItemIds.has(shownPeek.id)}
          onToggleCollapse={() => toggleSubItemCollapse(shownPeek.id)}
          rollupText={nestSubItems ? subIssueRollupText(shownPeek.id) : null}
          isNested={
            nestSubItems &&
            effectiveSubItemRows.find((entry) => entry.id === shownPeek.id)?.parentId != null
          }
          onPromote={() => promoteSubIssue(shownPeek.id)}
          nestTargetTitle={nestTargetFor(shownPeek.id)?.title ?? null}
          onNest={() => {
            const target = nestTargetFor(shownPeek.id);
            if (target) void moveSubIssueRow(shownPeek.id, target.id);
          }}
          mutualRelations={mutualRelationsFor(shownPeek.id)}
          properties={properties}
          primaryId={primary?.id ?? null}
          computedFor={(property) => computedFor(shownPeek, property)}
          valueFor={(propertyId) => valueFor(shownPeek, propertyId)}
          relationOptionsFor={relationOptionsFor}
          peopleOptions={members ?? []}
          workspaceId={workspaceId}
          editable={editable && !shownPeek.locked}
          onRunAi={property=>onRunAi(shownPeek,property)}
          layout={viewConfig.propertyLayout}
          {...(editable && !schemaLockedState
            ? {
                onLayoutChange: (next: PropertyLayout) =>
                  setViewConfig({ propertyLayout: next }),
              }
            : {})}
          onChange={(propertyId, value) => setValue(shownPeek.id, propertyId, value)}
          onRenamePrimary={(text) => setPrimary(shownPeek, text)}
          onSaveArtwork={(key, value) => changeRowArtwork(shownPeek, key, value)}
        />
        </RecordDiscussionLayout>
      )}

      <Dialog
        open={optionsEditor !== null}
        onOpenChange={(next) => {
          if (!next) setOptionsEditor(null);
        }}
      >
        {optionsEditor && (
          <LazyPropertyOptionsEditor
            locale={locale}
            property={optionsEditor}
            onClose={() => setOptionsEditor(null)}
          />
        )}
      </Dialog>

      <PromptDialog
        open={promptState !== null}
        locale={locale}
        title={
          promptState?.kind === "formula"
            ? t(locale, "formulaWord")
            : promptState?.kind === "renameView"
              ? t(locale, "rename")
              : t(locale, "configureButton")
        }
        description={
          promptState?.kind === "formula"
            ? `Available: prop("Name"), + - * / %, if(), concat(), round(), min(), max(), length(), upper(), lower(), contains(), empty()`
            : promptState?.kind === "renameView"
              ? undefined
              : t(locale, "buttonPromptDesc")
        }
        fields={
          promptState?.kind === "formula"
            ? [
                {
                  name: "expression",
                  label: `${t(locale, "formulaFor")} “${promptState.property.name}”`,
                  defaultValue:
                    (promptState.property.config as { expression?: string } | null)?.expression ??
                    "",
                  multiline: true,
                  placeholder: 'concat(prop("Name"), " — done")',
                },
              ]
            : promptState?.kind === "renameView"
              ? [
                  {
                    name: "name",
                    label: t(locale, "nameLabel"),
                    defaultValue: promptState.view.name,
                  },
                ]
              : [
                  {
                    name: "target",
                    label: t(locale, "targetPropertyLabel"),
                    placeholder: "Status",
                    hint: t(locale, "targetHint"),
                  },
                  {
                    name: "value",
                    label: t(locale, "valueToSetLabel"),
                    placeholder: "Done",
                    hint: t(locale, "valueHint"),
                  },
                ]
        }
        confirmLabel={
          promptState?.kind === "formula"
            ? t(locale, "saveFormula")
            : promptState?.kind === "renameView"
              ? t(locale, "save")
              : t(locale, "saveButton")
        }
        onSubmit={(values) => {
          if (!promptState) return;
          if (promptState.kind === "formula") onEditFormula(promptState.property, values.expression);
          else if (promptState.kind === "renameView") renameView(promptState.view, values.name);
          else onConfigureButton(promptState.property, values.target, values.value);
        }}
        onClose={() => setPromptState(null)}
      />

      {/* Destructive actions are gated behind the design-system ConfirmDialog:
          a property delete drops every row's values for it, and a row delete
          trashes the row — neither should ever fire from a stray click. */}
      <ConfirmDialog
        open={tabs.removing !== null}
        onOpenChange={open => { if (!open) tabs.setRemoving(null); }}
        tone="danger"
        title={locale.startsWith("zh") ? "删除视图“" + tabs.removing?.name + "”？"
          : "Delete view “" + tabs.removing?.name + "”?"}
        description={locale.startsWith("zh") ? "这会移除此视图及其设置。数据库中的所有页面都会保留。"
          : "This removes the view and its settings. All pages in the database will be kept."}
        confirmLabel={t(locale, "delete")}
        cancelLabel={t(locale, "cancel")}
        onConfirm={() => void tabs.confirmRemove()}
      />
      <ConfirmDialog
        open={propertyToDelete !== null}
        onOpenChange={(next) => {
          if (!next) setPropertyToDelete(null);
        }}
        tone="danger"
        title={`${t(locale, "deleteProperty")}: ${propertyToDelete?.name ?? ""}`}
        description={t(locale, "deletePropWarn")}
        confirmLabel={t(locale, "deleteProperty")}
        cancelLabel={t(locale, "cancel")}
        onConfirm={() => {
          const target = propertyToDelete;
          if (!target) return;
          setPropertyToDelete(null);
          startTransition(async () => {
            const result = await deletePropertyAction(target.id);
            if ("error" in result) toast.error(result.error);
            else toast.success(`${t(locale, "deletedPrefix")} “${target.name}”`);
            router.refresh();
          });
        }}
      />

      <ConfirmDialog
        open={rowToDelete !== null}
        onOpenChange={(next) => {
          if (!next) setRowToDelete(null);
        }}
        tone="danger"
        title={t(locale, "deleteRow")}
        description={
          rowToDelete
            ? rowsById.get(rowToDelete)?.title || t(locale, "untitled")
            : undefined
        }
        confirmLabel={t(locale, "deleteRow")}
        cancelLabel={t(locale, "cancel")}
        onConfirm={() => {
          const target = rowToDelete;
          if (!target) return;
          setRowToDelete(null);
          confirmRemoveRow(target);
        }}
      />

      <ConfirmDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        tone="danger"
        title={`${t(locale, "deleteRow")} (${selectedRowIds.length})`}
        description={t(locale, "dbRowTrashed")}
        confirmLabel={t(locale, "delete")}
        cancelLabel={t(locale, "cancel")}
        onConfirm={confirmRemoveSelectedRows}
      />
    </div>
  );
}


export {
  ROW_HOVER_TINT,
  ROW_ACCENT_RAIL,
  peekScrimClass,
  peekScrimStyle,
  peekPanelClass,
  peekPanelStyle,
  peekRail,
  peekRowClass,
  PeekHeader,
  PeekRow,
  PeekTitle,
} from "@/components/database/database-peek";
