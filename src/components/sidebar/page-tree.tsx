"use client";

import { preloadEditor } from "@/components/editor/preload-editor";
import { preloadDatabase } from "@/components/database/database-surface";

import { GroupHeader, ViewAll, useSectionDisplay } from "./group-header";
import { visibleBranches } from "@/lib/sidebar-pages";
import { PageOptions, type PageOptionAction } from "./page-options";
import { useFlipList } from "@/lib/layout-shift";
import { previousPlacement, type PagePlacement } from "@/lib/page-placement";
import { useSidebar } from "./sidebar-context";
import { PageMovePicker } from "../page-move-picker";
import { Dialog, DialogContent } from "../ui/dialog";
import { desktopLabel } from "@/lib/desktop-locale";
import { PageGlyph } from "@/components/page-glyph";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  forwardRef,
  memo,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type SetStateAction,
  type UIEvent,
} from "react";
import { flushSync } from "react-dom";
import { ChevronRight, Plus } from "lucide-react";
import type { PageTreeNode } from "@/server/queries";
import {
  viewHref,
  viewNavigationRows,
  type NavigationRow,
} from "@/lib/database-navigation";
import {
  archivePageAction,
  restorePageAction,
  movePageAction,
  toggleFavoriteAction,
  updatePageAction,
} from "@/server/actions/pages";
import { duplicatePageSubtreeAction } from "@/server/actions/page-duplicate";
import { ticketFromPageAction } from "@/server/actions/tickets";
import { setPageTeamspaceAction } from "@/server/actions/teamspaces";
import { setPageProjectAction } from "@/server/actions/projects";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  ancestryOf,
  groupByParent,
  toggleExpanded,
  visibleChildren,
} from "@/lib/page-tree";
import {
  anchorForScroll,
  indexPageTree,
  windowPageTree,
  scrollToIndex,
  shouldVirtualize,
  visibleRange,
  type PageTreeRenderPlan,
  type PageTreeWindowOptions,
  type PageTreeWindowRange,
} from "@/lib/page-tree-window";
import {
  canDrop,
  dropIndicatorStyle,
  resolveDropTarget,
  type DropMode,
  type DropRect,
} from "@/lib/drag-drop-targets";
import { truncateEnd } from "@/lib/truncate";
import { DUR, EASE } from "@/lib/design-tokens";
import { useRecentVisits } from "@/components/workspace-pages";
import { toast } from "sonner";
import { actionError, safeAction } from "@/lib/actions-client";
import { Tooltip } from "@/components/ui/tooltip";
import { PageMenuButton, TreeNavigation } from "./tree-menus";

type StartTransition = (callback: () => void) => void;

type PageTreeProps = {
  tree: PageTreeNode[];
  teamspaces: { id: string; name: string; icon: string | null }[];
  projects: { id: string; name: string; icon: string | null }[];
  workspace: { id: string; slug: string; role?: string };
  locale: string;
  expanded: Set<string>;
  setExpanded: Dispatch<SetStateAction<Set<string>>>;
  pending: boolean;
  addPage: (parentId: string | null, type: "PAGE" | "DATABASE") => void;
  discuss: (pageId: string) => void;
  startTransition: StartTransition;
  children?: ReactNode;
  pageGroup?: "all" | "teamspaces" | "private";
  showPages?: boolean;
  showRecent?: boolean;
  showSubpages?: boolean;
};

/**
 * Longest page title the tree row renders, in code points. The row keeps its
 * `truncate` class (CSS still elides to the available width); this bounds the
 * *computed* string too, so a deep title stays short and a surrogate pair is
 * never sliced. See `@/lib/truncate`.
 */
const SIDEBAR_TITLE_MAX = 48;

/**
 * Longest teamspace name rendered as a section header above its branch tree, in
 * code points. Unlike the tree rows, the header `<p>` has no width budget of its
 * own, so a long teamspace name would wrap onto a second line or push the nav
 * wide. Bounding the *computed* label with `truncateEnd` (paired with the
 * `truncate` class for CSS elision) keeps it to one line; the head is kept,
 * matching the rows and menus, and a surrogate pair is never sliced. See
 * `@/lib/truncate`.
 */
const SECTION_LABEL_MAX = 32;

/**
 * How many recently visited pages the sidebar "Recent" section renders. The
 * history itself is capped at `MAX_RECENT_PAGES`; the sidebar shows a shorter
 * "top N" slice of it.
 */
const RECENT_SECTION_LIMIT = 5;

/**
 * Pure page-tree helpers (moveCandidates, grouping, expand toggles, the
 * visible-rows plan) live in `@/lib/page-tree` — extracted verbatim by B66 so
 * they are unit-testable without a DOM.
 *
 * W10 wires the un-wired `@/lib/page-tree-window` engine into this sidebar: the
 * big-tree path renders only the rows inside the viewport window, while a short
 * tree keeps the exact nested markup it always had. The mapping from the
 * windowing engine's plan to the props this component renders (section headers
 * plus page rows, each with an absolute `top`/`height`) is pure and exported
 * below, so it is provable in a node test without a DOM. See
 * `page-tree.test.ts`.
 */

/** Fixed row pitch of the virtualized sidebar, in px (matches the classic row). */
export const SIDEBAR_ROW_HEIGHT = 31;

/** Extra rows rendered above and below the viewport window. */
const SIDEBAR_OVERSCAN = 4;

/**
 * Assumed nav height (px) before the first client measurement, so the server
 * renders a plausible window instead of an empty one; the first layout effect
 * replaces it with the measured height.
 */
const SIDEBAR_VIEWPORT_FALLBACK = 600;

// ---------------------------------------------------------------------------
// Row motion — the pure class/state mapping (see docs/DESIGN_SYSTEM.md §6, §8).
//
// Every row state maps to token-only classes so the "hand-made" feel is provable
// in a node test without a DOM (`.test.ts`, node environment). Hover is a CSS
// pseudo-class that is always part of the row list; `selected`, `dragging` and
// `settling` are forwarded from component state. Nothing here invents a colour,
// duration, radius or z-index — it composes the design tokens.
// ---------------------------------------------------------------------------

/**
 * Interaction state of one tree row.
 *
 * - `selected` — the route's open page: accent-soft tint + accent left rail.
 * - `dragging` — the row under the pointer: 1:1 tracking (`.u-no-transition`),
 *   lifted above its siblings (shadow-2 + a slight scale).
 * - `settling` — the row just landed: plays the spring settle back to rest.
 */
export type PageRowState = {
  selected?: boolean;
  dragging?: boolean;
  settling?: boolean;
};

/**
 * Chevron rotation: 90° when open. The motion (a `transition-transform` at
 * `--dur-2` / `--ease-smooth`, the design system's "toggles" duration) is applied
 * as inline {@link PAGE_CHEVRON_MOTION} rather than an arbitrary duration
 * utility, so the duration still comes from the token layer. Never an ad-hoc
 * millisecond value.
 */
export function pageChevronClass(open: boolean): string {
  return cn("h-3.5 w-3.5 transition-transform", open && "rotate-90");
}

/** Token motion for {@link pageChevronClass}: `--dur-2` + `--ease-smooth`. */
export const PAGE_CHEVRON_MOTION: CSSProperties = {
  transitionDuration: "var(--dur-2)",
  transitionTimingFunction: "var(--ease-smooth)",
};

/**
 * The chevron button: a 20×20 hit area (`h-5 w-5` inner target) inside a 24 px
 * minimum row (`h-6 w-5`), so the control clears the 24 px touch baseline while
 * keeping the glyph small. `invisible` (not `hidden`) keeps the row's text
 * aligned for leaf pages.
 */
export function pageChevronButtonClass(hasChildren: boolean): string {
  return cn(
    "flex h-6 w-5 shrink-0 items-center justify-center rounded-control text-muted",
    "u-colors hover:text-fg",
    !hasChildren && "invisible",
  );
}

/**
 * The row chrome class list, keyed by interaction state.
 *
 * - Hover/press ride on the shared `u-colors` + `u-interactive` tokens, so hover
 *   is a background tint only (never size) and press is the shared `scale(0.985)`.
 * - A selected page uses the same neutral surface as the active section.
 * - `dragging` carries `.u-no-transition` (dragging is 1:1 — a transition would
 *   make the row lag the cursor).
 *
 * Pure: same state in, same string out.
 */
export function pageRowClass({
  selected = false,
  dragging = false,
}: PageRowState = {}): string {
  return cn(
    "group relative flex items-center rounded-control pr-0.5",
    "u-colors u-interactive hover:bg-surface-2",
    selected && "bg-surface-2 text-fg",
    dragging &&
      "u-no-transition z-[var(--z-drag)] scale-[1.02] opacity-60 shadow-2",
  );
}

/**
 * The focusable title link. `focus-ring` is the single shared focus treatment
 * (docs §8) — keyboard focus shows a ring, never the hover tint.
 */
export function pageRowLinkClass(renaming = false): string {
  return cn(
    "focus-ring flex h-full min-w-0 flex-1 items-center gap-2 rounded-control text-sm font-medium",
    renaming && "hidden",
  );
}

/**
 * The inline spring settle for a row that just landed from a drag: transform,
 * shadow and opacity ease back with `--ease-spring`. Applied as an inline style
 * because `.u-no-transition` (unlayered, `!important`) must still win *while*
 * dragging — inline styles are the only layer that composes cleanly with it.
 */
export function pageRowSettleStyle(settling: boolean): CSSProperties {
  if (!settling) return {};
  return {
    transition:
      "transform var(--dur-3) var(--ease-spring), box-shadow var(--dur-3) var(--ease-spring), opacity var(--dur-3) var(--ease-spring)",
  };
}

/**
 * An expanding/collapsing child list animates its height (`grid-template-rows`
 * 0fr→1fr) and opacity over `--dur-2` — a soft unfold, never a jarring pop. The
 * duration/easing come from {@link PAGE_TREE_CHILDREN_MOTION} (inline, so the
 * tokens are used, not an arbitrary duration utility). The inner wrapper
 * carries `min-h-0 overflow-hidden` so the grid row can actually shrink to
 * nothing (`PAGE_TREE_CHILDREN_INNER`).
 */
export function pageTreeChildrenClass(open: boolean): string {
  return cn(
    "grid overflow-hidden transition-[grid-template-rows,opacity]",
    open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
  );
}

/** Token motion for {@link pageTreeChildrenClass}: `--dur-2` + `--ease-smooth`. */
export const PAGE_TREE_CHILDREN_MOTION: CSSProperties = {
  transitionDuration: "var(--dur-2)",
  transitionTimingFunction: "var(--ease-smooth)",
};

/** Inner box of {@link pageTreeChildrenClass}; `min-h-0` lets the row collapse. */
export const PAGE_TREE_CHILDREN_INNER = "min-h-0 overflow-hidden";

// ---------------------------------------------------------------------------
// Drag auto-scroll — pure geometry, so the edge gesture is provable without a DOM.
// ---------------------------------------------------------------------------

/** Distance (px) from a scrollport edge that starts auto-scroll while dragging. */
export const EDGE_SCROLL_ZONE = 28;

/** Pixels scrolled per drag-over tick while the pointer is in an edge zone. */
export const EDGE_SCROLL_STEP = 14;

/**
 * How far a drag near the top/bottom edge should scroll the sidebar. Negative
 * scrolls up, positive down, `0` in the safe middle band. A non-positive `zone`
 * disables auto-scroll (returns `0`).
 */
export function edgeScrollDelta(
  clientY: number,
  top: number,
  bottom: number,
  zone: number = EDGE_SCROLL_ZONE,
  step: number = EDGE_SCROLL_STEP,
): number {
  if (zone <= 0) return 0;
  if (clientY < top + zone) return -step;
  if (clientY > bottom - zone) return step;
  return 0;
}

/**
 * Synthetic id prefix for a section-header row in the plan tree. Page ids are
 * cuids, so a collision with a real id is impossible.
 */
const SECTION_ID_PREFIX = "__sidebar_section__:";

/** A teamspace the sidebar groups root pages under. */
export type SidebarTeamspace = {
  id: string;
  name: string;
  icon: string | null;
};

/**
 * Whether the tree offers the "Move to teamspace" menu.
 *
 * Moving a page is a workspace write the server refuses for a guest
 * (`canEditContent`), so the door stays closed for them — even though a guest
 * does see the names of the teamspaces their own pages live in (the sidebar
 * draws a branch under that name).
 */
export function canMoveToTeamspace(
  teamspaces: readonly { id: string }[],
  role: string | undefined,
): boolean {
  return teamspaces.length > 0 && role !== "GUEST";
}

/** A section header turned into a virtualizable row. */
export type SidebarHeaderRow = {
  /** Synthetic id in the plan tree; never a real page id. */
  id: string;
  kind: "teamspace" | "private";
  label: string;
  icon: string | null;
};

/**
 * One item the virtualizer draws: a section header or a page row, positioned
 * absolutely in the full scroll content. `height` is the plan's row height for
 * every item, so the DOM stays in sync with the windowing math.
 */
export type SidebarRenderItem =
  | {
      kind: "header";
      id: string;
      header: SidebarHeaderRow;
      top: number;
      height: number;
    }
  | {
      kind: "row";
      id: string;
      node: PageTreeNode;
      depth: number;
      top: number;
      height: number;
      expanded: boolean;
      hasChildren: boolean;
    };

/** The sidebar's virtualization plan, mapped to render props. */
export type SidebarRenderPlan = {
  /** The raw windowing plan (full height + the rendered slice). */
  plan: PageTreeRenderPlan;
  /** `visibleRange(plan)` — the half-open rendered window. */
  window: PageTreeWindowRange;
  /** Only the windowed items, positioned for absolute rendering. */
  items: SidebarRenderItem[];
  /** Header rows by synthetic id, for the item mapping. */
  headers: ReadonlyMap<string, SidebarHeaderRow>;
  /** Real page ids in visible order (headers removed) — keyboard-nav order. */
  rowIds: string[];
  /** Visible item count (headers + rows) — the virtualization input. */
  count: number;
  /** Whether this many items warrant virtualization. */
  virtualized: boolean;
};

/** A `PageTreeNode` stand-in for a section header, so it rides the same plan. */
function headerNode(header: SidebarHeaderRow): PageTreeNode {
  return {
    id: header.id,
    parentId: null,
    teamspaceId: null,
    title: header.label,
    icon: header.icon,
    type: "PAGE",
    position: -1,
    isFavorite: false,
  };
}

/**
 * Flatten the sidebar into windowed render items.
 *
 * The component's visual order is *sectioned* (each teamspace's roots, then the
 * private roots) rather than the raw `position` order `flattenTree` walks. To
 * feed that order through the fixed-height `buildRenderPlan`, each section's
 * header becomes a synthetic root and the section's roots are re-parented under
 * it; descendants are untouched. `flattenTree` then emits header → rows →
 * header → rows, exactly the order the nested renderer produced, and the whole
 * thing — headers included — windows uniformly. The resulting plan row `depth`
 * is one deeper than the visual indent, so `depth - 1` is what a row renders
 * with.
 *
 * Pure and deterministic; no DOM, no clock, no mutation of `tree`.
 */
export function buildSidebarRenderPlan(
  tree: readonly PageTreeNode[],
  teamspaces: readonly SidebarTeamspace[],
  options: PageTreeWindowOptions,
  group: "all" | "teamspaces" | "private" = "all",
): SidebarRenderPlan {
  return windowSidebarTree(
    indexSidebarTree(tree, teamspaces, options.expandedIds, group),
    options,
  );
}

/** Rebuild the section, keyboard and node indices together on tree changes. */
export function indexSidebarTree(
  tree: readonly PageTreeNode[],
  teamspaces: readonly SidebarTeamspace[],
  expanded: ReadonlySet<string> | undefined,
  group: "all" | "teamspaces" | "private" = "all",
) {
  const roots = tree.filter((node) => node.parentId === null);
  const headers = new Map<string, SidebarHeaderRow>();
  const planTree: PageTreeNode[] = [];

  const addSection = (
    header: SidebarHeaderRow,
    sectionRoots: PageTreeNode[],
  ) => {
    headers.set(header.id, header);
    planTree.push(headerNode(header));
    for (const root of sectionRoots) {
      planTree.push({ ...root, parentId: header.id });
    }
  };

  for (const teamspace of group === "private" ? [] : teamspaces) {
    const sectionRoots = roots.filter(
      (node) => node.teamspaceId === teamspace.id,
    );
    if (sectionRoots.length === 0) continue;
    addSection(
      {
        id: `${SECTION_ID_PREFIX}teamspace:${teamspace.id}`,
        kind: "teamspace",
        label: teamspace.name,
        icon: teamspace.icon,
      },
      sectionRoots,
    );
  }

  // The private section header always renders (even with no roots), matching the
  // nested renderer, so it is part of the plan whenever the tree is non-empty.
  if (group !== "teamspaces")
    addSection(
      {
        id: `${SECTION_ID_PREFIX}private`,
        kind: "private",
        label: "",
        icon: null,
      },
      roots.filter((node) => !node.teamspaceId),
    );

  for (const node of tree) {
    if (node.parentId !== null) planTree.push(node);
  }

  // A header is always open (its children are the section).
  const expandedIds = new Set(expanded);
  for (const id of headers.keys()) expandedIds.add(id);

  const index = indexPageTree(planTree, expandedIds);
  return {
    index,
    headers,
    byId: new Map(tree.map((node) => [node.id, node])),
    rowIds: index.visibleIds.filter((id) => !headers.has(id)),
  };
}

export function windowSidebarTree(
  { index, headers, byId, rowIds }: ReturnType<typeof indexSidebarTree>,
  options: Omit<PageTreeWindowOptions, "expandedIds">,
): SidebarRenderPlan {
  const plan = windowPageTree(index, options);
  const items: SidebarRenderItem[] = [];
  for (const row of plan.rows) {
    const header = headers.get(row.id);
    if (header) {
      items.push({
        kind: "header",
        id: row.id,
        header,
        top: row.top,
        height: row.height,
      });
      continue;
    }
    const node = byId.get(row.id);
    if (!node) continue;
    items.push({
      kind: "row",
      id: row.id,
      node,
      depth: Math.max(0, row.depth - 1),
      top: row.top,
      height: row.height,
      expanded: row.expanded,
      hasChildren: row.hasChildren,
    });
  }

  return {
    plan,
    window: visibleRange(plan),
    items,
    headers,
    rowIds,
    count: plan.visibleIds.length,
    virtualized: shouldVirtualize(plan.visibleIds.length),
  };
}

/**
 * Small trackpad moves can stay inside the overscan. Refresh that buffer
 * before it runs out. A scrollbar jump past it needs new rows before paint.
 */
export function sidebarScrollUpdate(plan: PageTreeRenderPlan, top: number) {
  const { rowHeight, viewportHeight, startIndex, endIndex, totalHeight } = plan;
  const above = startIndex === 0 ? Infinity : top - startIndex * rowHeight;
  const below = endIndex * rowHeight >= totalHeight
    ? Infinity
    : endIndex * rowHeight - (top + viewportHeight);
  const margin = Math.min(above, below);
  if (margin < 0) return "exposed";
  return margin <= rowHeight * (SIDEBAR_OVERSCAN / 2) ? "refill" : "covered";
}

/**
 * Presentational shell for one tree row: the accent/selection chrome, the
 * chevron toggle and the title link. Everything stateful (menus, rename,
 * server actions) is injected as `children`, so this shell can be rendered in
 * isolation in a `renderToStaticMarkup` test for each row state.
 */
export type PageTreeRowProps = {
  id: string;
  title: string;
  icon: string | null;
  type: "PAGE" | "DATABASE";
  href: string;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  state?: PageRowState;
  renaming?: boolean;
  /** Inline drop indicator from `dropIndicatorStyle`, when this row is a target. */
  indicator?: CSSProperties | null;
  onToggle: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  draggable?: boolean;
  onDragStart?: (event: DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  /** Locale for the chevron's accessible name (defaults to English). */
  locale?: string;
};

export const PageTreeRow = forwardRef<HTMLDivElement, PageTreeRowProps>(
  function PageTreeRow(
    {
      id,
      title,
      icon,
      type,
      href,
      depth,
      hasChildren,
      expanded,
      state,
      renaming = false,
      indicator,
      onToggle,
      onKeyDown,
      draggable,
      onDragStart,
      onDragEnd,
      className,
      style,
      children,
      locale = "en",
      ...rest
    },
    ref,
  ) {
    return (
      <div
        {...rest}
        ref={ref}
        data-page-row
        data-page-id={id}
        data-selected={state?.selected ? "" : undefined}
        aria-current={state?.selected ? "page" : undefined}
        data-dragging={state?.dragging ? "" : undefined}
        tabIndex={-1}
        draggable={draggable}
        onKeyDown={onKeyDown}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        className={cn(pageRowClass(state), className)}
        style={{
          paddingLeft: depth * 14,
          ...pageRowSettleStyle(Boolean(state?.settling)),
          ...(indicator ?? null),
          ...style,
        }}
      >
        <button
          type="button"
          aria-label={
            expanded ? t(locale, "toggleCollapse") : t(locale, "toggleExpand")
          }
          aria-expanded={hasChildren ? expanded : undefined}
          onClick={onToggle}
          className={cn(pageChevronButtonClass(hasChildren), "focus-ring")}
        >
          <span
            aria-hidden
            className="flex h-5 w-5 items-center justify-center"
          >
            <ChevronRight
              className={pageChevronClass(expanded)}
              style={PAGE_CHEVRON_MOTION}
            />
          </span>
        </button>
        <Link
          href={href}
          draggable={false}
          prefetch={false}
          className={pageRowLinkClass(renaming)}
          onPointerEnter={type === "DATABASE" ? preloadDatabase : preloadEditor}
          onFocus={type === "DATABASE" ? preloadDatabase : preloadEditor}
        >
          <span className="w-4 shrink-0 text-center text-sm">
            <PageGlyph icon={icon} type={type} />
          </span>
          <span className={cn("truncate", state?.selected && "font-medium")}>
            {truncateEnd(title || "Untitled", SIDEBAR_TITLE_MAX)}
          </span>
        </Link>
        {children}
      </div>
    );
  },
);

/**
 * The animated child list. Children stay mounted while the branch collapses so
 * the `0fr` grid transition has something to shrink (a jarring pop otherwise);
 * once the transition ends they unmount, keeping a collapsed subtree out of the
 * DOM (and out of the tab order — `inert` while closed). Server rendering mounts
 * only what an open branch needs. Build nested rows lazily too, so a closed
 * folder with thousands of pages costs just its own row, even during SSR.
 */
function TreeBranch({
  open,
  children,
}: {
  open: boolean;
  children: ReactNode | (() => ReactNode);
}) {
  // Derived state, adjusted during render: on open, content is present in the
  // same commit the wrapper grows, so the transition has a from/to to animate.
  const [branch, setBranch] = useState(() => ({ open, present: open }));
  if (branch.open !== open) {
    setBranch({ open, present: branch.present || open });
  }
  return (
    <div
      className={pageTreeChildrenClass(open)}
      style={PAGE_TREE_CHILDREN_MOTION}
      aria-hidden={!open}
      inert={!open}
      onTransitionEnd={(event) => {
        if (!open && event.target === event.currentTarget) {
          setBranch({ open, present: false });
        }
      }}
    >
      <div className={PAGE_TREE_CHILDREN_INNER}>
        {branch.present && (typeof children === "function" ? children() : children)}
      </div>
    </div>
  );
}

export function PageTree({
  tree,
  teamspaces,
  projects,
  workspace,
  locale,
  expanded,
  setExpanded,
  pending,
  addPage,
  discuss,
  startTransition,
  children,
  pageGroup = "all",
  showPages = true,
  showRecent = false,
  showSubpages = false,
}: PageTreeProps) {
  const router = useRouter();
  const route = usePathname();
  const { visits, contentPath, openInTab, openInPeek, viewId } =
    useRecentVisits();
  const pathname = contentPath || route;

  const [moving, setMoving] = useState<string | null>(null);
  const [closedSections, setClosedSections] = useState<Set<string>>(
    () => new Set(),
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  // Virtualization geometry (W10). `viewportHeight` starts at a plausible
  // fallback so SSR draws a window, then the first layout effect measures the
  // real nav; `scrollTop` mirrors the nav's scroll offset; `pendingFocusId`
  // re-focuses a row that had to be scrolled into the window first.
  const navRef = useRef<HTMLElement | null>(null);
  const [viewportHeight, setViewportHeight] = useState(
    SIDEBAR_VIEWPORT_FALLBACK,
  );
  const [scrollTop, setScrollTop] = useState(0);
  const [pendingFocusId, setPendingFocusId] = useState<string | null>(null);

  /** The page currently open in the route, when it is a bare page URL. */
  const pagePrefix = `/w/${workspace.slug}/`;
  const activePageId =
    pathname.startsWith(pagePrefix) &&
    !pathname.slice(pagePrefix.length).includes("/")
      ? pathname.slice(pagePrefix.length)
      : null;

  // Keep the root reachable even when it falls outside the section limit.
  // The header shows the path. Navigation must never expand the path here.
  const activeRoot = useMemo(
    () => activePageId ? ancestryOf(tree, activePageId)[0]?.id : undefined,
    [tree, activePageId],
  );
  const { limit, sort } = useSectionDisplay("private");
  const closed = closedSections.has("private");
  const allRows = useMemo(() => viewNavigationRows(tree), [tree]);
  const { tree: navigation, hasMore } = useMemo(
    () => visibleBranches(allRows, limit, sort, activeRoot, closed),
    [allRows, limit, sort, activeRoot, closed],
  );
  const sectionTitle = t(locale, useSidebar()?.local ? "pages" : "privatePages");
  const privatePath = pagePrefix + "library?tab=private";
  const privateHeader = (
    <GroupHeader
      id="private"
      title={sectionTitle}
      href={privatePath}
      open={!closed}
      toggle={() =>
        setClosedSections((prev) => toggleExpanded(prev, "private"))
      }
      add={workspace.role !== "GUEST" ? () => addPage(null, "PAGE") : undefined}
      disabled={pending}
    />
  );
  const byParent = useMemo(() => groupByParent(navigation), [navigation]);

  // Scrolling updates a handful of rows without walking the whole workspace.
  const sidebarIndex = useMemo(
    () => indexSidebarTree(navigation, teamspaces, expanded, pageGroup),
    [navigation, teamspaces, expanded, pageGroup],
  );
  const geometry = useMemo(
    () =>
      windowSidebarTree(sidebarIndex, {
        rowHeight: SIDEBAR_ROW_HEIGHT,
        viewportHeight,
        scrollTop,
        overscan: SIDEBAR_OVERSCAN,
      }),
    [sidebarIndex, viewportHeight, scrollTop],
  );

  /** Above the threshold the tree renders as a windowed flat list. */
  const virtualizing = geometry.virtualized;

  // Crossing the windowing threshold replaces the nested DOM with flat
  // rows (or vice versa). Remember the specific control, not just the page.
  const branchChange = useRef<{
    id: string;
    windowed: boolean;
    scrollTop: number;
    focus: "button" | "a" | null;
  } | null>(null);
  const toggle = (id: string) => {
    const active = document.activeElement;
    const focused = active?.closest<HTMLElement>("[data-page-row]")?.dataset.pageId === id;
    const top = Math.max(0, navRef.current?.scrollTop ?? 0);
    branchChange.current = {
      id,
      windowed: virtualizing,
      scrollTop: top,
      focus: focused ? (active?.matches("button") ? "button" : "a") : null,
    };
    if (!virtualizing) setScrollTop(top);
    setExpanded((prev) => toggleExpanded(prev, id));
  };

  const remote = (
    fn: () => Promise<unknown>,
    message?: string,
    undo?: () => void,
  ) =>
    startTransition(async () => {
      const outcome = await safeAction(fn, { retries: 0 });
      const error = outcome.ok ? actionError(outcome.value) : outcome.error;
      if (error) {
        toast.error(error);
        return;
      }
      if (message)
        toast.success(
          message,
          undo
            ? { action: { label: desktopLabel(locale, "Undo"), onClick: undo } }
            : undefined,
        );
      router.refresh();
    });

  /**
   * Duplicate a page and its subtree (`duplicatePageSubtreeAction` plans the
   * copy via `@/lib/page-duplicate`), then land on the copy. Unlike `remote`
   * this navigates instead of refreshing, so the new branch is in view.
   */
  const duplicate = (node: PageTreeNode) =>
    startTransition(async () => {
      const outcome = await safeAction(() =>
        duplicatePageSubtreeAction(node.id),
      );
      const value = outcome.ok ? outcome.value : { error: outcome.error };
      if ("error" in value) {
        toast.error(value.error);
        return;
      }
      toast.success("Page duplicated");
      router.push(`/w/${workspace.slug}/${value.id}`);
      router.refresh();
    });

  /**
   * Trash a page. If it is the page currently on screen, leave the dead route
   * before the server refresh can paint a 404: fall back to the parent when
   * there is one, otherwise the workspace home.
   */
  const archive = (node: PageTreeNode) =>
    startTransition(async () => {
      const outcome = await safeAction(() => archivePageAction(node.id));
      const error = outcome.ok ? actionError(outcome.value) : outcome.error;
      if (error) {
        toast.error(error);
        return;
      }
      toast.success(desktopLabel(locale, "Moved to trash"), {
        action: {
          label: desktopLabel(locale, "Undo"),
          onClick: () => remote(() => restorePageAction(node.id)),
        },
      });
      const href = `/w/${workspace.slug}/${node.id}`;
      if (pathname === href) {
        router.push(
          node.parentId
            ? `/w/${workspace.slug}/${node.parentId}`
            : `/w/${workspace.slug}`,
        );
      } else {
        router.refresh();
      }
    });

  /** id → node, for the drag helpers' parent lookups. */
  const byId = useMemo(
    () => new Map(tree.map((node) => [node.id, node])),
    [tree],
  );

  const recentNodes = useMemo(
    () =>
      visits
        .map((entry) => byId.get(entry.pageId))
        .filter((node): node is PageTreeNode => node !== undefined)
        .slice(0, RECENT_SECTION_LIMIT),
    [visits, byId],
  );

  /**
   * Direct child pages of the page currently open in the route, for the
   * sidebar "Sub-pages" section. Empty when no bare page URL is active or the
   * open page has no children, so the section only appears when it has content.
   */
  const subPages = useMemo(
    () =>
      showSubpages && activePageId ? tree.filter((page) => page.parentId === activePageId) : [],
    [showSubpages, activePageId, tree],
  );

  // The selected link changes colour, but only a change in visible order or
  // indentation needs the position of every item before the next paint.
  const rowOrder = useMemo(
    () => geometry.plan.visibleIds.map(id => id + ":" + (byId.get(id)?.parentId ?? "")).join("\0"),
    [geometry.plan.visibleIds, byId],
  );
  useFlipList(navRef, [rowOrder]);

  // Drag-and-drop intention (docs "Drag & drop"): the pointer is hit-tested by
  // `resolveDropTarget` over the rows currently laid out in the nav and gated by
  // `canDrop`, so no ad-hoc edge/indent math lives here. `draggingId` is the row
  // being dragged and `dropTarget` the resolved `{ id, mode }` the indicator
  // draws. The drop still goes through `movePageAction` (server permission +
  // cycle checks) via `remote`, so this only decides *where* a drop would land.
  const dragStartX = useRef(0);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    mode: DropMode;
  } | null>(null);
  // The row that just landed: it plays the spring settle back to rest for
  // `DUR.slow`, then the class is dropped so the inline transition clears.
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (settleTimer.current) clearTimeout(settleTimer.current);
    },
    [],
  );

  // Keep the plan's viewport in sync with the real nav height. A layout effect
  // runs before paint, so the window is sized correctly with no visible flash;
  // a ResizeObserver follows sidebar/show-hide changes.
  useLayoutEffect(() => {
    const container = navRef.current;
    if (!container) return;
    const measure = () => setViewportHeight(container.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const handleScroll = (event: UIEvent<HTMLElement>) => {
    if (!virtualizing) return;
    const top = Math.max(0, event.currentTarget.scrollTop);
    const update = sidebarScrollUpdate(geometry.plan, top);
    if (update === "exposed") flushSync(() => setScrollTop(top));
    else if (update === "refill") setScrollTop(top);
  };

  // Re-pin the row at the viewport top across expand/collapse: when the visible
  // id list changes (not merely the scroll), `anchorForScroll` maps the old
  // scrollTop onto the new list so the same row stays put.
  const prevPlanRef = useRef<PageTreeRenderPlan | null>(null);
  useLayoutEffect(() => {
    const previous = prevPlanRef.current;
    prevPlanRef.current = geometry.plan;
    // WebKit can reset the scroll offset while the old rows are detached.
    // Carry the offset captured before the toggle across this DOM swap.
    const change = branchChange.current;
    const replaced = change && change.windowed !== virtualizing;
    if (!virtualizing) {
      if (replaced && navRef.current) navRef.current.scrollTop = change.scrollTop;
      return;
    }
    const nextIds = geometry.plan.visibleIds;
    if (previous?.visibleIds === nextIds && previous.viewportHeight === viewportHeight) return;
    const container = navRef.current;
    if (!container) return;
    if (
      previous &&
      previous.visibleIds !== nextIds &&
      (previous.visibleIds.length !== nextIds.length ||
        previous.visibleIds.some((id, index) => id !== nextIds[index]))
    ) {
      container.scrollTop = anchorForScroll(
        previous, geometry.plan, replaced ? change.scrollTop : container.scrollTop,
      );
    }
    // A shorter tree or a larger viewport can clamp the offset with no event.
    // Also pick up native scrolls made while rendering the unwindowed tree.
    setScrollTop(Math.max(0, container.scrollTop));
  }, [geometry.plan, viewportHeight, virtualizing]);

  // Preserve the parent and rotate its chevron across a renderer change.
  // Only a deliberate expansion reveals children. Recycling rows on a scroll
  // must not start animations or pull focus back into the tree.
  useLayoutEffect(() => {
    const change = branchChange.current;
    branchChange.current = null;
    if (!change || (!change.windowed && !virtualizing)) return;
    const row = navRef.current?.querySelector<HTMLElement>(
      '[data-page-row][data-page-id="' + CSS.escape(change.id) + '"]',
    );
    if (!row) return;
    const replaced = change.windowed !== virtualizing;
    if (replaced && change.focus && document.activeElement === document.body) {
      row.querySelector<HTMLElement>(change.focus)?.focus({ preventScroll: true });
    }
    if (
      !row.animate || document.body.dataset.dragging === "1" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) return;
    const open = expanded.has(change.id);
    const timing = { duration: DUR.base, easing: EASE.smooth };
    if (replaced) {
      row.querySelector("button[aria-expanded] > span")?.animate(
        [{ transform: open ? "rotate(-90deg)" : "rotate(90deg)" }, { transform: "none" }],
        timing,
      );
    }
    const slot = row.parentElement;
    if (!virtualizing || !open || !slot) return;
    const depth = Number(slot.dataset.depth);
    let child = slot.nextElementSibling;
    while (child && Number(child.getAttribute("data-depth")) > depth) {
      child.animate([{ opacity: 0 }, { opacity: 1 }], timing);
      child = child.nextElementSibling;
    }
  }, [expanded, virtualizing]);

  // Focus a row that had to be scrolled into the window on the previous frame.
  useLayoutEffect(() => {
    if (!pendingFocusId) return;
    const container = navRef.current;
    if (!container) return;
    const rows = container.querySelectorAll<HTMLElement>("[data-page-row]");
    for (const row of rows) {
      if (row.dataset.pageId !== pendingFocusId) continue;
      const link = row.querySelector<HTMLAnchorElement>("a[href]");
      (link ?? row).focus();
      setPendingFocusId(null);
      return;
    }
  }, [pendingFocusId, geometry.plan]);

  /** The laid-out rows, measured fresh so scroll/collapse stay in sync. */
  const dropRects = (): DropRect[] => {
    const container = navRef.current;
    if (!container) return [];
    const rects: DropRect[] = [];
    container
      .querySelectorAll<HTMLElement>("[data-page-row]")
      .forEach((element) => {
        const id = element.dataset.pageId;
        if (!id || element.hasAttribute("data-db-view")) return;
        const box = element.getBoundingClientRect();
        rects.push({ id, top: box.top, height: box.height });
      });
    return rects;
  };

  const parentOf = (id: string) => byId.get(id)?.parentId ?? null;

  /** Start the post-drop spring settle for a row, replacing any in flight. */
  const beginSettle = (id: string) => {
    setSettlingId(id);
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => setSettlingId(null), DUR.slow);
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, id: string) => {
    setDraggingId(id);
    setDropTarget(null);
    dragStartX.current = event.clientX;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", id);
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setDropTarget(null);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (!draggingId) return;
    // Auto-scroll near either edge so a row can be dragged to an off-screen
    // target: pure `edgeScrollDelta` over the nav's client box.
    const container = navRef.current;
    if (container) {
      const box = container.getBoundingClientRect();
      const delta = edgeScrollDelta(event.clientY, box.top, box.bottom);
      if (delta !== 0) container.scrollTop += delta;
    }
    const rects = dropRects();
    if (rects.length === 0) return;
    // Rightward travel promotes the hover to `inside` (re-parent) — the
    // drag-right-to-nest gesture handled by `resolveDropTarget`.
    const resolved = resolveDropTarget(rects, event.clientY, {
      indentOffset: event.clientX - dragStartX.current,
    });
    const resolvedId = rects[resolved.index]?.id;
    if (!resolvedId || !canDrop(draggingId, resolvedId, parentOf)) {
      setDropTarget(null);
      return;
    }
    // Only a valid target accepts the drop (preventDefault enables it).
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropTarget?.id !== resolvedId || dropTarget.mode !== resolved.mode)
      setDropTarget({ id: resolvedId, mode: resolved.mode });
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setDropTarget(null);
  };

  const movePage = (
    node: PageTreeNode,
    parentId: string | null,
    placement?: PagePlacement,
  ) => {
    const previous = previousPlacement(tree, node.id, node.parentId);
    remote(
      () => movePageAction(node.id, parentId, placement),
      desktopLabel(locale, "Page moved"),
      () => remote(() => movePageAction(node.id, node.parentId, previous)),
    );
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    const draggedId = draggingId;
    const target = dropTarget;
    setDraggingId(null);
    setDropTarget(null);
    if (!draggedId || !target) return;
    // The row has stopped tracking the cursor: let it spring back to rest.
    beginSettle(draggedId);
    const draggedNode = byId.get(draggedId);
    const targetNode = byId.get(target.id);
    if (!draggedNode || !targetNode) return;
    if (!canDrop(draggedId, targetNode.id, parentOf)) return;
    const parentId =
      target.mode === "inside" ? targetNode.id : targetNode.parentId;
    const anchor =
      target.mode === "inside"
        ? undefined
        : { targetId: targetNode.id, side: target.mode };
    if (!anchor && parentId === draggedNode.parentId) return;
    movePage(draggedNode, parentId, anchor);
    if (!anchor && parentId && !expanded.has(parentId)) toggle(parentId);
  };

  /**
   * Move DOM focus to a tree row's link (fallback: the row container itself).
   * When virtualizing, a row outside the window is not in the DOM: centre it
   * with `scrollToIndex` and let the pending-focus effect land on it once the
   * window re-renders.
   */
  const focusRow = (id: string) => {
    const container = navRef.current;
    if (!container) return;
    const rows = container.querySelectorAll<HTMLElement>("[data-page-row]");
    for (const row of rows) {
      if (row.dataset.pageId !== id) continue;
      const link = row.querySelector<HTMLAnchorElement>("a[href]");
      (link ?? row).focus();
      return;
    }
    if (!virtualizing) return;
    const index = geometry.plan.visibleIds.indexOf(id);
    if (index < 0) return;
    container.scrollTop = scrollToIndex(geometry.plan, index);
    setPendingFocusId(id);
  };

  /**
   * Roving keyboard navigation for the visible page tree (WAI-ARIA tree
   * pattern): Up/Down step between the visible rows in render order, Home/End
   * jump to the ends, Right expands a collapsed row or steps into its first
   * child, and Left collapses an open row or steps out to its parent. The order
   * comes from the render plan's `rowIds` (section order, headers removed), so
   * navigation keeps working once virtualization has laid out only a window of
   * rows — focusing an off-window row scrolls it in first. Typing in the inline
   * rename field and modifier-key combos are left to the browser (the rename
   * input and menus keep their own key handling).
   */
  const handleTreeKeyDown = (
    event: KeyboardEvent<HTMLDivElement>,
    id: string,
  ) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const element = event.target as HTMLElement | null;
    if (
      element &&
      (element.tagName === "INPUT" || element.tagName === "TEXTAREA")
    ) {
      return;
    }
    const navIds = geometry.rowIds;
    const index = navIds.indexOf(id);
    if (index === -1) return;
    const children = byParent.get(id) ?? [];
    const isOpen = expanded.has(id);
    const parentId =
      byId.get(id)?.parentId ??
      navigation.find((item) => item.id === id)?.parentId ??
      null;
    const focusAt = (next: number) => {
      const nextId = navIds[next];
      if (nextId) focusRow(nextId);
    };
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusAt(Math.min(index + 1, navIds.length - 1));
        break;
      case "ArrowUp":
        event.preventDefault();
        focusAt(Math.max(index - 1, 0));
        break;
      case "Home":
        event.preventDefault();
        focusAt(0);
        break;
      case "End":
        event.preventDefault();
        focusAt(navIds.length - 1);
        break;
      case "ArrowRight":
        event.preventDefault();
        // Closed parent: open it (a second Right then steps into the child).
        if (children.length > 0) {
          if (isOpen) focusAt(index + 1);
          else toggle(id);
        }
        break;
      case "ArrowLeft":
        event.preventDefault();
        if (children.length > 0 && isOpen) toggle(id);
        else if (parentId) focusRow(parentId);
        break;
      default:
        break;
    }
  };

  const destinations = useMemo(
    () => canMoveToTeamspace(teamspaces, workspace.role) ? teamspaces : [],
    [teamspaces, workspace.role],
  );
  const optionsFor = (node: PageTreeNode) => {
    const href = `/w/${workspace.slug}/${node.id}`;
    const act = (action: PageOptionAction, id: string | null = null) => {
      switch (action) {
        case "rename":
          requestAnimationFrame(() => {
            setRenameValue(node.title);
            setRenamingId(node.id);
          });
          break;
        case "move":
          requestAnimationFrame(() => setMoving(node.id));
          break;
        case "favorite":
          remote(() => toggleFavoriteAction(workspace.id, node.id));
          break;
        case "tab":
          if (openInTab) openInTab(node.id);
          else router.push(href);
          break;
        case "peek":
          if (openInPeek) openInPeek(node.id);
          else router.push(href);
          break;
        case "duplicate":
          duplicate(node);
          break;
        case "archive":
          archive(node);
          break;
        case "add":
          addPage(node.id, "PAGE");
          break;
        case "discuss":
          discuss(node.id);
          break;
        case "teamspace":
          remote(() => setPageTeamspaceAction(node.id, id));
          break;
        case "project":
          remote(() => setPageProjectAction(node.id, id));
          break;
        case "ticket":
          startTransition(async () => {
            const result = await safeAction(
              () => ticketFromPageAction(node.id),
              { retries: 0 },
            );
            const value = result.ok ? result.value : { error: result.error };
            if ("error" in value) {
              toast.error(value.error);
              return;
            }
            toast.success(
              desktopLabel(locale, "Created ticket") + " " + value.key,
            );
            router.push("/w/" + workspace.slug + "/tickets");
            router.refresh();
          });
          break;
      }
    };
    return {
      node,
      href,
      locale,
      projects,
      act,
      canEdit: workspace.role !== "GUEST",
      teamspaces: destinations,
    };
  };

  // Handlers need the latest focus order, drop target and current tabs.
  // Update only after a commit. Row render never reads from this ref.
  const handlers: TreeRowEvents = {
    toggle,
    addPage,
    handleDragStart,
    handleDragEnd,
    setRenameValue,
    cancelRename: () => setRenamingId(null),
    finishRename(node, value) {
      setRenamingId(null);
      if (value !== node.title)
        remote(() => updatePageAction(node.id, { title: value }));
    },
    act: (node, action, id) => optionsFor(node).act(action, id),
    keyDown(event, node) {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.nativeEvent.isComposing &&
        renamingId === null &&
        !event.defaultPrevented &&
        !event.currentTarget.closest('[role="menu"]') &&
        event.currentTarget.contains(event.target as Node)
      ) {
        const key = event.key.toLowerCase();
        const action = event.shiftKey
          ? key === "r"
            ? "rename"
            : key === "p"
              ? "move"
              : key === "enter"
                ? "tab"
                : null
          : key === "d"
            ? "duplicate"
            : null;
        if (action && (workspace.role !== "GUEST" || action === "tab")) {
          event.preventDefault();
          optionsFor(node).act(action);
          return;
        }
      }
      handleTreeKeyDown(event, node.id);
    },
  };
  const events = useRef(handlers);
  useLayoutEffect(() => { events.current = handlers; });

  /** One page row: expand toggle, link, inline rename, menus and drag handlers. */
  const renderRow = (node: NavigationRow, depth: number) => {
    if (node.viewId && node.parentId) {
      const db = byId.get(node.parentId);
      const activeId =
        db?.views?.find((view) => view.id === viewId)?.id ?? db?.views?.[0]?.id;
      const selected =
        node.parentId === activePageId && activeId === node.viewId;
      return (
        <div
          data-page-row
          data-page-id={node.id}
          data-db-view={node.viewId}
          data-selected={selected ? "" : undefined}
          className={pageRowClass({ selected })}
          style={{ paddingLeft: depth * 14 }}
          onKeyDown={(event) => handleTreeKeyDown(event, node.id)}
        >
          <Link
            href={viewHref(workspace.slug, node.parentId, node.viewId)}
            scroll={false}
            draggable={false}
            onPointerEnter={preloadDatabase}
            onFocus={preloadDatabase}
            prefetch={false}
            className={pageRowLinkClass(false)}
            aria-current={selected ? "page" : undefined}
          >
            <span aria-hidden className="shrink-0 text-muted">
              •
            </span>
            <span className="truncate">{node.title}</span>
          </Link>
        </div>
      );
    }
    const href = `/w/${workspace.slug}/${node.id}`;
    return (
      <TreeEntry
        node={node}
        href={href}
        depth={depth}
        hasChildren={!!byParent.get(node.id)?.length}
        expanded={expanded.has(node.id)}
        active={pathname === href}
        dragging={draggingId === node.id}
        settling={settlingId === node.id}
        renameValue={renamingId === node.id ? renameValue : null}
        indicator={dropTarget?.id === node.id
          ? dropIndicatorStyle({ index: 0, mode: dropTarget.mode })
          : null}
        canEdit={workspace.role !== "GUEST"}
        projects={projects}
        teamspaces={destinations}
        pending={pending}
        locale={locale}
        events={events}
      />
    );
  };

  /**
   * The classic nested renderer, used below the virtualization threshold so a
   * short tree keeps its exact markup (nested `<ul>`, `space-y-px`, section
   * spacing). Above the threshold the windowed flat list takes over instead.
   */
  const renderNodes = (
    parentId: string | null,
    depth: number,
    rootFilter?: (node: PageTreeNode) => boolean,
  ) => {
    const nodes = visibleChildren(byParent, parentId, rootFilter);
    if (nodes.length === 0) return null;
    return (
      <ul>
        {nodes.map((node) => (
          <li key={node.id} data-flip-id={node.id}>
            {renderRow(node, depth)}
            {(byParent.get(node.id)?.length ?? 0) > 0 && (
              <TreeBranch open={expanded.has(node.id)}>
                {() => renderNodes(node.id, depth + 1)}
              </TreeBranch>
            )}
          </li>
        ))}
      </ul>
    );
  };

  /**
   * The virtualized tree: only the plan's windowed items are materialised, each
   * absolutely positioned at its plan `top` inside a spacer of the full visible
   * height. Headers and rows both use the plan's row height, so the DOM pitch
   * always matches the windowing math. The classic markup is untouched below
   * the threshold. The two layouts have different offset parents, so they
   * use distinct FLIP ids to avoid interpreting a new origin as a move.
   */
  const renderVirtual = () => (
    <div className="relative" style={{ height: geometry.plan.totalHeight }}>
      {geometry.items.map((item) =>
        item.kind === "header" ? (
          <div
            key={item.id}
            className="absolute left-0 right-0"
            style={{ top: item.top, height: item.height }}
          >
            {item.header.kind === "private" ? (
              privateHeader
            ) : (
              <p className="truncate px-1 pt-1 text-xs font-semibold text-fg-subtle">
                {item.header.icon ?? "👥"}{" "}
                {truncateEnd(item.header.label, SECTION_LABEL_MAX)}
              </p>
            )}
          </div>
        ) : (
          <div
            key={item.id}
            data-flip-id={"window:" + item.node.id}
            data-depth={item.depth}
            className="absolute left-0 right-0"
            style={{ top: item.top, height: item.height }}
          >
            {renderRow(item.node, item.depth)}
          </div>
        ),
      )}
    </div>
  );

  const treeGroup = (id: string, label: string, content: ReactNode) => {
    const open = !closedSections.has(id);
    return (
      <div key={id} className="group/section mb-4">
        {id === "private" ? (
          privateHeader
        ) : (
          <button
            type="button"
            className="focus-ring min-w-0 gap-1 rounded-control hover:bg-surface-2"
            data-sidebar-section
            aria-expanded={open}
            onClick={() =>
              setClosedSections((prev) => toggleExpanded(prev, id))
            }
          >
            <span className="truncate">{label}</span>
            <ChevronRight
              className={cn(
                "size-3 u-transform",
                open && "rotate-90 opacity-0 group-hover/section:opacity-100",
              )}
            />
          </button>
        )}
        <TreeBranch open={open}>
          {content}
          {id === "private" && hasMore && <ViewAll href={privatePath} />}
        </TreeBranch>
      </div>
    );
  };

  return (
    <>
      {moving && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setMoving(null);
          }}
        >
          <DialogContent
            className="action-popover page-move-layer"
            data-actions-view="move"
            overlayClassName="finder-overlay"
            aria-label={desktopLabel(locale, "Move to")}
          >
            <PageMovePicker
              pages={tree}
              locale={locale}
              pageId={moving}
              move={(id) => {
                setMoving(null);
                const node = byId.get(moving);
                if (node && node.parentId !== id) movePage(node, id);
              }}
            />
          </DialogContent>
        </Dialog>
      )}
      <TreeNavigation
        menuFor={(id) => {
          const node = byId.get(id);
          return node && <PageOptions key={id} {...optionsFor(node)} context />;
        }}
        data-sidebar-tree={pageGroup}
        ref={navRef}
        aria-label={t(locale, "pages")}
        className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-2 pb-3"
        onScroll={handleScroll}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {showPages &&
          (virtualizing ? (
            <>
              {renderVirtual()}
              {pageGroup !== "teamspaces" && !closed && hasMore && (
                <ViewAll href={privatePath} />
              )}
            </>
          ) : (
            <>
              {pageGroup !== "private" &&
                teamspaces.map((teamspace) => {
                  const content = renderNodes(
                    null,
                    0,
                    (node) => node.teamspaceId === teamspace.id,
                  );
                  return (
                    content &&
                    treeGroup(
                      teamspace.id,
                      (teamspace.icon ? teamspace.icon + " " : "") +
                        truncateEnd(teamspace.name, SECTION_LABEL_MAX),
                      content,
                    )
                  );
                })}
              {pageGroup !== "teamspaces" &&
                treeGroup(
                  "private",
                  sectionTitle,
                  renderNodes(null, 0, (node) => !node.teamspaceId) ??
                    (workspace.role !== "GUEST" ? (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => addPage(null, "PAGE")}
                        className="focus-ring flex w-full items-center gap-2 rounded-control px-2.5 py-1.5 text-sm text-muted hover:bg-surface-2"
                      >
                        <Plus className="size-4" />
                        {t(locale, "add")}
                      </button>
                    ) : null),
                )}
            </>
          ))}
        {showSubpages && subPages.length > 0 && (
          <div className="mt-4">
            <p className="px-1 pb-1 text-xs font-semibold text-fg-subtle">
              Sub-pages
            </p>
            <ul>
              {subPages.map((node) => {
                const href = `/w/${workspace.slug}/${node.id}`;
                return (
                  <li key={node.id}>
                    <Link
                      href={href}
                      aria-current={pathname === href ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2 rounded-control px-1 py-1 text-sm u-colors hover:bg-surface-2",
                        pathname === href && "bg-surface-2 font-medium text-fg",
                      )}
                    >
                      <span className="w-4 shrink-0 text-center text-sm">
                        <PageGlyph icon={node.icon} type={node.type} />
                      </span>
                      <span className="truncate">
                        {truncateEnd(
                          node.title || "Untitled",
                          SIDEBAR_TITLE_MAX,
                        )}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {showRecent && recentNodes.length > 0 && (
          <div className="mt-4">
            <p className="px-1 pb-1 text-xs font-semibold text-fg-subtle">
              Recent
            </p>
            <ul>
              {recentNodes.map((node) => {
                const href = `/w/${workspace.slug}/${node.id}`;
                return (
                  <li key={node.id}>
                    <Link
                      href={href}
                      aria-current={pathname === href ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2 rounded-control px-1 py-1 text-sm u-colors hover:bg-surface-2",
                        pathname === href && "bg-surface-2 font-medium text-fg",
                      )}
                    >
                      <span className="w-4 shrink-0 text-center text-sm">
                        <PageGlyph icon={node.icon} type={node.type} />
                      </span>
                      <span className="truncate">
                        {truncateEnd(
                          node.title || "Untitled",
                          SIDEBAR_TITLE_MAX,
                        )}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {children}
      </TreeNavigation>
    </>
  );
}

type TreeRowEvents = {
  keyDown: (event: KeyboardEvent<HTMLDivElement>, node: PageTreeNode) => void;
  handleDragStart: (event: DragEvent<HTMLDivElement>, id: string) => void;
  handleDragEnd: () => void;
  toggle: (id: string) => void;
  addPage: PageTreeProps["addPage"];
  setRenameValue: (value: string) => void;
  finishRename: (node: PageTreeNode, title: string) => void;
  cancelRename: () => void;
  act: (node: PageTreeNode, action: PageOptionAction, id?: string | null) => void;
};

type TreeEntryProps = Pick<PageTreeProps, "pending" | "locale" | "projects" | "teamspaces"> & {
  events: RefObject<TreeRowEvents>;
  node: PageTreeNode;
  href: string;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  active: boolean;
  dragging: boolean;
  settling: boolean;
  canEdit: boolean;
  indicator: PageTreeRowProps["indicator"];
  renameValue: string | null;
};

/** Navigation changes the selected rows. Unaffected links, icons and menus
 * can keep their existing React subtrees and keyboard focus. */
const TreeEntry = memo(function TreeEntry({
  events, node, href, depth, hasChildren, expanded, active, dragging, settling,
  canEdit, indicator, renameValue, pending, locale, projects, teamspaces,
}: TreeEntryProps) {
  const menuTriggerId = "sidebar-page-menu-" + node.id;
  return (
    <PageTreeRow
      id={node.id}
      title={node.title}
      icon={node.icon}
      type={node.type}
      href={href}
      depth={depth}
      hasChildren={hasChildren}
      expanded={expanded}
      state={{
        selected: active,
        dragging,
        settling,
      }}
      renaming={renameValue !== null}
      indicator={indicator}
      onToggle={() => events.current.toggle(node.id)}
      onKeyDown={(event) => events.current.keyDown(event, node)}
      draggable
      onDragStart={(event) => events.current.handleDragStart(event, node.id)}
      onDragEnd={() => events.current.handleDragEnd()}
      locale={locale}
    >
      {renameValue !== null && (
        <input
          autoFocus
          value={renameValue}
          onFocus={(event) => event.currentTarget.select()}
          aria-label={t(locale, "nameLabel")}
          onChange={(event) => events.current.setRenameValue(event.target.value)}
          onBlur={() => events.current.finishRename(node, renameValue)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229)
              return;
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") events.current.cancelRename();
          }}
          className="min-w-0 flex-1 rounded-control border-control bg-bg px-1 py-0.5 text-sm outline-none focus-ring"
        />
      )}
      <div className="absolute end-0.5 flex flex-row-reverse items-center rounded-control bg-surface-2 opacity-0 u-transform pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-[[data-state=open]]:opacity-100">
        <Tooltip label={t(locale, "addSubPage")}>
          <button
            type="button"
            aria-label={t(locale, "addSubPage")}
            disabled={pending}
            onClick={() => events.current.addPage(node.id, "PAGE")}
            className="focus-ring u-interactive flex h-6 w-6 items-center justify-center rounded-control text-muted hover:bg-bg disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </Tooltip>
        <PageMenuButton id={menuTriggerId} label={t(locale, "pageOptions")}>
          <PageOptions context={false} node={node} href={href} locale={locale}
            canEdit={canEdit} projects={projects} teamspaces={teamspaces}
            act={(action, id) => events.current.act(node, action, id)} />
        </PageMenuButton>
      </div>
    </PageTreeRow>
  );
});
