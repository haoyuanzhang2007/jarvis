"use client";
import { shelfDiscussion } from "@/lib/shelf";
import {hasAutofill} from "@/lib/property-autofill";

import { createPortal } from "react-dom";
import { RowPageControls } from "./row-page-controls";
import { useSurfaceTransition } from "../ui/use-surface-transition";
import { RowDock, useSplitPane } from "../split-pane";
import { useContext, type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { Ban, ChevronDown, ChevronRight, ChevronsRight, ChevronUp, Ellipsis, Expand, X } from "lucide-react";
import dynamic from "next/dynamic";
import { focusPageBody } from "@/lib/editor-events";
import {OPEN_CHAT_EVENT} from "../topbar/chat-bridge";
import { PeekArtwork, type SaveArtwork } from "./peek-artwork";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Z } from "@/lib/design-tokens";
import { t } from "@/lib/i18n";
import { useIsMac } from "@/lib/use-is-mac";
import {
  OPTION_FOREGROUND,
  type DBProperty,
  type DBRow,
} from "@/components/database/database-types";
import { Title } from "@radix-ui/react-dialog";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FloatingHostProvider } from "@/components/ui/floating-layer";
import { Cell, PropertyGlyph } from "./view-parts";
import { pagePropertyPlan } from "@/lib/page-property-layout";
import type { PropertyLayout } from "@/lib/property-layout-engine";
import { PropertyLayoutControl } from "./property-layout-control";

const PeekBody = dynamic(() => import("./peek-body").then(module => module.PeekBody), {
  ssr: false,
  loading: () => <div className="db-body-loading" aria-busy="true" />,
});

/**
 * The tint a hovered/selected row shares between the table body
 * (`view-renderers.tsx`) and the peek, so the two surfaces read as one.
 */
export const ROW_HOVER_TINT = "hover:bg-surface-2/60";

/** The rail the open row carries when it has no colour of its own. */
export const ROW_ACCENT_RAIL = "3px solid var(--accent)";

/** The peek scrim: a fixed `--overlay` wash at `Z.overlay`. */
export function peekScrimClass(): string {
  return "fixed inset-0 bg-overlay u-colors";
}

/** The scrim's fade — token-only, so reduced-motion neutralises it globally. */
export function peekScrimStyle(entered: boolean): CSSProperties {
  return {
    zIndex: Z.overlay,
    opacity: entered ? 1 : 0,
    transition: "opacity var(--dur-3) var(--ease-smooth)",
  };
}

/** The entrance: the design system's named right-drawer animation. */
export function peekPanelClass(entered: boolean): string {
  return entered ? "animate-slide-in-right" : "";
}

/**
 * The panel's inline motion. While open the named animation owns the transform;
 * on the way out the exact mirror (`translateX(8px)` + fade) replays on the
 * `--dur-3` token — no ad-hoc millisecond anywhere, and `Z.modal` either way.
 */
export function peekPanelStyle(entered: boolean): CSSProperties {
  if (entered) return { zIndex: Z.modal };
  return {
    zIndex: Z.modal,
    transform: "translateX(8px)",
    opacity: 0,
    transition:
      "transform var(--dur-3) var(--ease-smooth), opacity var(--dur-3) var(--ease-smooth)",
  };
}

/**
 * The rail colour for a row: the table body's stripe hue when the row carries a
 * colour (the same `OPTION_FOREGROUND` map `view-renderers.tsx` uses), otherwise the
 * accent token — so the peek's selected rail always matches the table.
 */
export function peekRail(rowColor?: string | null): string {
  return rowColor ? `3px solid ${OPTION_FOREGROUND[rowColor] ?? rowColor}` : ROW_ACCENT_RAIL;
}

/** A peek row's shared treatment: the table body tint + a colour transition. */
export function peekRowClass(): string {
  return cn("u-colors rounded-control", ROW_HOVER_TINT);
}

/** Navigation stays visible as the page scrolls. Row changes keep the drawer mounted. */
export function PeekHeader({
  row, locale, workspaceSlug, rowColor, onClose, onPrevious, onNext, children, centered, workspaceId, canShare,
}: {
  row: DBRow;
  locale: string;
  workspaceSlug: string;
  rowColor: string | null;
  onClose: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  children?: ReactNode;
  workspaceId?: string;
  canShare?: boolean;
  centered?: boolean;
}) {
  const isMac = useIsMac();
  const open = t(locale, "openAsPage");
  const close = centered ? t(locale, "close") : t(locale, "closeSidePeek");
  const previous = locale.startsWith("zh") ? "上一页" : "Previous page";
  const next = locale.startsWith("zh") ? "下一页" : "Next page";
  return (
    <header data-testid="peek-header" className="db-peek-head">
      <button type="button" aria-label={close} title={close + "  Esc"} onClick={onClose}
        className="focus-ring">{centered ? <X /> : <ChevronsRight />}</button>
      <Link href={`/w/${workspaceSlug}/${row.id}`} aria-label={open} title={open}
        onClick={onClose} className="focus-ring"><Expand /></Link>
      <button type="button" aria-label={previous} title={previous + (isMac ? "  ⌃⇧K" : "  Ctrl+K")} disabled={!onPrevious}
        onClick={onPrevious} className="focus-ring"><ChevronUp /></button>
      <button type="button" aria-label={next} title={next + (isMac ? "  ⌃⇧J" : "  Ctrl+J")} disabled={!onNext}
        onClick={onNext} className="focus-ring"><ChevronDown /></button>
      <span className={cn("db-peek-current", peekRowClass())} style={{ borderInlineStart: peekRail(rowColor) }}>
        {row.title || t(locale, "untitled")}
      </span>
      <div className="ms-auto" />
      {workspaceId && <RowPageControls key={row.id} pageId={row.id} workspaceId={workspaceId}
        workspaceSlug={workspaceSlug} locale={locale} canShare={!!canShare}/>}
      <div id={"discussion-button-"+row.id} className="empty:hidden"/>
      {children && (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" aria-label={t(locale, "layoutWord")} title={t(locale, "layoutWord")}
              className="focus-ring"><Ellipsis /></button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-fit">{children}</PopoverContent>
        </Popover>
      )}
    </header>
  );
}

export function PeekTitle({ row, locale, editable, onRename, primaryId }: {
  row: DBRow;
  locale: string;
  editable: boolean;
  onRename: (value: string) => void;
  primaryId: string | null;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const untitled = t(locale, "untitled");
  const text = row.title === "Untitled" ? "" : row.title;
  const resize = (element: HTMLTextAreaElement) => {
    element.style.height = "0px";
    element.style.height = element.scrollHeight + "px";
  };
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    if (document.activeElement !== element) element.value = text;
    resize(element);
    if (typeof ResizeObserver === "undefined") return;
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      resize(element);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, editable]);
  return (
    <h2 className="db-peek-title" data-testid={primaryId ? "peek-row-" + primaryId : undefined}>
      {editable ? (
        <textarea
          ref={field}
          aria-label={t(locale, "nameLabel")}
          defaultValue={text}
          placeholder={untitled}
          rows={1}
          maxLength={500}
          className="focus-ring"
          onInput={event => resize(event.currentTarget)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.value = text;
              resize(event.currentTarget);
              event.currentTarget.blur();
            } else if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
              focusPageBody(row.id);
            }
          }}
          onBlur={event => {
            const value = event.currentTarget.value.replace(/[\r\n]+/g, " ").trim();
            event.currentTarget.value = value;
            resize(event.currentTarget);
            if (value !== text) onRename(value || "Untitled");
          }}
        />
      ) : text || untitled}
    </h2>
  );
}

/** A labelled property. Formula, rollup and system cells are read-only. */
import {CellComment,commentShortcut} from "./cell-comment";
export function PeekRow({
  rowId,discussed,
  locale,
  property,
  computed,
  value,
  relationOptions,
  peopleOptions,
  workspaceId,
  editable,
  compact = false,
  onRunAi,
  onChange,
}: {
  locale: string;
  property: DBProperty;
  rowId?:string;
  discussed?:boolean;
  computed: string | undefined;
  value: unknown;
  relationOptions: { id: string; title: string; icon: string | null }[];
  peopleOptions: { id: string; name: string }[];
  workspaceId: string;
  editable: boolean;
  /** Stack label above value, for a two-column property grid. */
  compact?: boolean;
  onRunAi?:()=>void|Promise<void>;
  onChange: (value: unknown) => void;
}) {
  return (
    <div
      data-testid={`peek-row-${property.id}`}
      data-disc-row={rowId} data-disc-owner={rowId} data-disc-property={property.id}
      onKeyDownCapture={rowId?commentShortcut:undefined}
      className={cn(
        "-mx-1 grid items-start gap-3 rounded-control px-1 py-2",
        compact ? "grid-cols-1 gap-1" : "grid-cols-[7.5rem_1fr]",
        peekRowClass(),
      )}
    >
      <dt className="flex items-center gap-1.5 truncate text-muted" title={property.name}>
        <PropertyGlyph type={property.type} />
        <span className="truncate">{property.name}</span>
      </dt>
      <dd className="relative min-w-0" data-empty-label={locale.startsWith("zh") ? "空" : "Empty"}>
        {computed !== undefined ? (
          <span className="text-muted">{computed}</span>
        ) : (
          <Cell
            locale={locale}
            property={property}
            value={value}
            onRunAi={onRunAi}
            relationOptions={relationOptions}
            peopleOptions={peopleOptions}
            workspaceId={workspaceId}
            editable={editable}
            onChange={onChange}
          />
        )}
      </dd>
      {rowId&&(editable||discussed)&&<CellComment locale={locale} name={property.name} open={discussed}/>}
    </div>
  );
}

export function PeekProperties({
  rowId,discussed,
  locale, workspaceId, properties, primaryId, computedFor, valueFor,
  relationOptionsFor, peopleOptions, editable, layout, onChange, onRunAi,
}: {
  locale: string;
  properties: DBProperty[];
  rowId?:string;
  discussed?:string[];
  primaryId: string | null;
  computedFor: (property: DBProperty) => string | undefined;
  valueFor: (propertyId: string) => unknown;
  relationOptionsFor: (propertyId: string) => { id: string; title: string; icon: string | null }[];
  peopleOptions: { id: string; name: string }[];
  workspaceId: string;
  editable: boolean;
  /** Persisted page-property layout for this view (`config.propertyLayout`). */
  layout?: unknown;
  onRunAi?:(property:DBProperty)=>void|Promise<void>;
  onChange: (propertyId: string, value: unknown) => void;
}) {
  const gridRef = useRef<HTMLDListElement>(null);
  const [layoutWidth, setLayoutWidth] = useState<number>();
  useEffect(() => {
    const element = gridRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (typeof width === "number" && width > 0) setLayoutWidth(width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The primary field lives above the grid as the page title. Exclude it
  // from layout resolution so it cannot leave an empty column in the grid.
  const fields = properties.filter(property => property.id !== primaryId);
  const propertyPlan = pagePropertyPlan(layout, fields, {
    widthBucket: layoutWidth === undefined ? "medium" : "narrow",
    ...(layoutWidth === undefined ? {} : { availableWidth: layoutWidth }),
  });
  const propertyById = new Map(properties.map((property) => [property.id, property]));
  const layoutRows = propertyPlan.placements.flatMap((placement) => {
    const property = propertyById.get(placement.propertyId);
    return property ? [{ placement, property }] : [];
  });

  return (
    <dl
      ref={gridRef}
      className="db-row-grid grid gap-x-4 text-sm"
      data-testid="peek-property-grid"
      data-columns={propertyPlan.plan.columns}
      style={{
        gridTemplateColumns: `repeat(${propertyPlan.plan.columns}, minmax(0, 1fr))`,
      }}
    >
      {layoutRows.map(({ placement, property }) => (
        <div
          key={property.id}
          data-column={placement.column}
          data-row={placement.row}
          className={cn(
            "min-w-0 border-b border-border",
            placement.column > 0 &&
              propertyPlan.plan.columns === 2 &&
              propertyPlan.layout.dividers &&
              "border-l pl-4",
          )}
          style={
            placement.span === 2 && propertyPlan.plan.columns === 2
              ? { gridColumn: "1 / -1" }
              : undefined
          }
        >
          <PeekRow
            rowId={rowId} discussed={discussed?.includes(property.id)}
            locale={locale}
            property={property}
            computed={computedFor(property)}
            value={valueFor(property.id)}
            relationOptions={relationOptionsFor(property.id)}
            peopleOptions={peopleOptions}
            workspaceId={workspaceId}
            editable={editable}
            compact={propertyPlan.plan.columns === 2}
            onRunAi={hasAutofill(property)&&onRunAi?()=>onRunAi(property):undefined}
            onChange={(value) => onChange(property.id, value)}
          />
        </div>
      ))}
    </dl>
  );
}

/**
 * The side peek panel.
 *
 * The parent owns when the drawer mounts and when it has finished entering, so
 * the exit animation can play after the selection clears. Everything the panel
 * renders is passed in already resolved: the row, its dependency/sub-issue
 * summaries, the relation counts, and the per-property value accessors.
 */
export function DatabasePeek({
  row,
  locale,
  workspaceSlug,
  rowColor,
  entered,
  canShare,
  centered = false,
  visible = true,
  onExited,
  onClose,
  onReturnFocus,
  onPrevious,
  onNext,
  dependencySummary,
  blockedByTitles,
  dependencyEditor,
  subItemCount,
  collapsed,
  onToggleCollapse,
  rollupText,
  isNested,
  onPromote,
  nestTargetTitle,
  onNest,
  mutualRelations,
  properties,
  primaryId,
  computedFor,
  valueFor,
  relationOptionsFor,
  peopleOptions,
  workspaceId,
  editable,
  layout,
  onLayoutChange,
  onRunAi,
  onChange,
  onRenamePrimary,
  onSaveArtwork,
}: {
  row: DBRow;
  locale: string;
  workspaceSlug: string;
  rowColor: string | null;
  entered: boolean;
  centered?: boolean;
  canShare?: boolean;
  visible?: boolean;
  onExited?: () => void;
  onClose: () => void;
  onReturnFocus?: (id: string) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  dependencySummary: string;
  blockedByTitles: string[];
  /** Editable direct blocker/blocked lists, supplied only for editors. */
  dependencyEditor?: ReactNode;
  subItemCount: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  rollupText: string | null;
  isNested: boolean;
  onPromote: () => void;
  /** Preceding top-level row offered as the new parent, when there is one. */
  nestTargetTitle: string | null;
  onNest: () => void;
  mutualRelations: number;
  properties: DBProperty[];
  primaryId: string | null;
  computedFor: (property: DBProperty) => string | undefined;
  valueFor: (propertyId: string) => unknown;
  relationOptionsFor: (propertyId: string) => { id: string; title: string; icon: string | null }[];
  peopleOptions: { id: string; name: string }[];
  workspaceId: string;
  editable: boolean;
  /** Persisted page-property layout for this view (`config.propertyLayout`). */
  layout?: unknown;
  /** Persist a layout change; omitted for readers without edit access. */
  onLayoutChange?: (layout: PropertyLayout) => void;
  onRunAi?:(property:DBProperty)=>void|Promise<void>;
  onChange: (propertyId: string, value: unknown) => void;
  onRenamePrimary: (text: string) => void;
  onSaveArtwork?: SaveArtwork;
}) {
  const setDocked = useContext(RowDock);
  const slot = !centered && setDocked && typeof document !== "undefined"
    ? document.getElementById("workspace-row-dock") : null;
  useLayoutEffect(() => {
    if (!slot || !setDocked || !visible) return;
    setDocked(true);
    return () => setDocked(false);
  }, [slot, setDocked, visible]);
  const [access, setAccess] = useState<{ pageId: string; editable: boolean }>();
  const canEditArtwork = editable && !row.locked && access?.pageId === row.id && access.editable;
  const panelRef = useRef<HTMLElement | null>(null);
  // Radix owns the center dialog's exit and returns focus when it unmounts.
  // The side panel instead finishes its own transform before releasing space.
  useSurfaceTransition(panelRef, !visible && !centered ? "close" : null, () => onExited?.());
  const isMac = useIsMac();
  useEffect(() => {
    if (!entered) return;
    const navigate = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey !== isMac ||
          event.defaultPrevented || event.isComposing ||
          document.querySelector('[role=dialog][data-state=open]:not([data-center-peek]), [role=menu][data-state=open], [role=listbox]')) return;
      const key = event.key.toLowerCase();
      if (key !== "k" && key !== "j") return;
      event.preventDefault();
      event.stopPropagation();
      (key === "k" ? onPrevious : onNext)?.();
    };
    window.addEventListener("keydown", navigate, true);
    return () => window.removeEventListener("keydown", navigate, true);
  }, [entered, isMac, onNext, onPrevious]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(()=>{
    const openLog=(event:Event)=>{
      const detail=(event as CustomEvent<{discussionPageId?:string}>).detail;
      if(detail?.discussionPageId===row.id)onCloseRef.current();
    };
    window.addEventListener(OPEN_CHAT_EVENT,openLog);
    return ()=>window.removeEventListener(OPEN_CHAT_EVENT,openLog);
  },[row.id]);

  const unnamed = !row.title || row.title === "Untitled";
  const focusRow = () => {
    const panel = panelRef.current;
    if (!panel) return;
    panel.scrollTop = 0;
    if (editable && unnamed) {
      panel.querySelector<HTMLTextAreaElement>(".db-peek-title textarea")?.select();
    } else {
      panel.focus({ preventScroll: true });
    }
  };
  useEffect(() => {
    if (visible && !centered) focusRow();
    // Run only on navigation. Saving the title must not steal the editor's caret.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.id, visible, centered]);

  useEffect(() => {
    if (centered || !visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"]')) return;
      onCloseRef.current();
    };
    // The editor can handle Escape itself (slashes, selections, AI).
    // Observe it at the drawer boundary before another panel consumes it.
    const inBody = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape" || event.isComposing) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches(".ProseMirror") ||
        !panelRef.current?.contains(target) || !window.getSelection()?.isCollapsed ||
        target.closest('[data-writing=true], [data-block-selected]:not([data-block-selected="0"])') ||
        document.querySelector('[role=dialog], [role=menu], .page-find, [role=listbox]')) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    document.addEventListener("keydown", inBody, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", inBody, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [centered, visible]);

  const saved = shelfDiscussion(properties, valueFor, row.title, editable && !row.locked);
  const layoutControl = !saved && onLayoutChange && editable
    ? pagePropertyPlan(layout, properties, { widthBucket: "medium" }).baseLayout : null;

  const panel = (
      <aside
        ref={panelRef}
        tabIndex={-1}
        data-testid="peek-drawer"
        data-row-id={row.id}
        onScroll={event => {
          const panel = event.currentTarget;
          panel.dataset.scrolled = String(panel.scrollTop > 108);
        }}
        data-state={centered ? undefined : entered ? "open" : "closed"}
        inert={!visible && !centered}
        role={centered ? "region" : "complementary"}
        aria-label={t(locale, "rowLabel")}
        className={cn(
          "db-peek surface-raised scrollbar-thin fixed inset-y-0 right-0 w-[26rem] max-w-full overflow-y-auto p-5 outline-none",
          "focus-ring",
          !centered && peekPanelClass(entered),
        )}
        style={centered ? undefined : peekPanelStyle(entered)}
      >
        <PeekHeader
          centered={centered}
          canShare={canShare}
          workspaceId={workspaceId}
          row={row}
          locale={locale}
          workspaceSlug={workspaceSlug}
          rowColor={rowColor}
          onClose={onClose}
          onPrevious={onPrevious}
          onNext={onNext}
        >
          {onLayoutChange && layoutControl && (
            <PropertyLayoutControl
              compact
              layout={layoutControl}
              properties={properties}
              locale={locale}
              onChange={onLayoutChange}
            />
          )}
        </PeekHeader>
        <div className="db-peek-heading" key={row.id}>
          <PeekArtwork row={row} workspaceId={workspaceId} locale={locale}
            onSave={canEditArtwork ? onSaveArtwork : undefined} />
          <PeekTitle row={row} locale={locale} editable={editable && !row.locked}
            primaryId={primaryId} onRename={onRenamePrimary} />
        </div>
        {!saved && <PeekProperties
          key={"grid-" + row.id} rowId={row.id} discussed={row.discussed}
          locale={locale}
          workspaceId={workspaceId}
          properties={properties}
          primaryId={primaryId}
          computedFor={computedFor}
          valueFor={valueFor}
          relationOptionsFor={relationOptionsFor}
          peopleOptions={peopleOptions}
          editable={editable}
          layout={layout}
          onRunAi={onRunAi}
          onChange={onChange}
        />}
        {(dependencySummary || dependencyEditor || subItemCount > 0 || mutualRelations > 0 ||
          nestTargetTitle || isNested || rollupText !== null) && (
          <details className="db-relations" open={!!dependencySummary || blockedByTitles.length > 0}>
            <summary className="focus-ring"><ChevronRight className="size-4" />{locale.startsWith("zh") ? "关联关系" : "Relationships"}</summary>
            {/* R89.31 — the open row's dependency indicator: what blocks it and
                what it blocks, resolved to titles where the view has them. Blank
                (and rendered nothing) until the caller supplies edges. */}
            {dependencySummary !== "" && (
              <p className="mb-2 flex items-center gap-1.5 text-xs text-muted">
                <Ban className="h-3.5 w-3.5" aria-hidden />
                <span>{dependencySummary}</span>
              </p>
            )}
            {blockedByTitles.length > 0 && (
              <p className="mb-2 text-xs text-muted">
                {t(locale, "relationBlockedBy")}: {blockedByTitles.join(", ")}
              </p>
            )}
            {dependencyEditor}
            {/* R89.30 — sub-issue controls: fold children, read the rolled-up
                estimate/done state, or promote a nested row to the top level.
                No-ops until rows carry a `parentId`. */}
            {subItemCount > 0 && (
              <button
                type="button"
                onClick={onToggleCollapse}
                className="focus-ring u-colors mb-2 flex items-center gap-1.5 rounded-sm text-xs text-accent hover:underline"
              >
                <ChevronRight
                  className={cn("h-3.5 w-3.5 transition-transform", !collapsed && "rotate-90")}
                />
                {collapsed ? t(locale, "toggleExpand") : t(locale, "toggleCollapse")} (
                {subItemCount} {t(locale, "subTicketMany")})
              </button>
            )}
            {rollupText !== null && <p className="mb-2 text-xs text-muted">{rollupText}</p>}
            {isNested && (
              <button
                type="button"
                aria-label={t(locale, "subticketsHeading")}
                title={t(locale, "subticketsHeading")}
                onClick={onPromote}
                className="focus-ring u-colors mb-2 flex items-center gap-1.5 rounded-sm text-xs text-accent hover:underline"
              >
                ↥ Move to top level
              </button>
            )}
            {!isNested && nestTargetTitle !== null && (
              <button
                type="button"
                aria-label={`${t(locale, "subticketsHeading")}: ${nestTargetTitle}`}
                title={`${t(locale, "subticketsHeading")}: ${nestTargetTitle}`}
                onClick={onNest}
                className="focus-ring u-colors mb-2 flex items-center gap-1.5 rounded-sm text-xs text-accent hover:underline"
              >
                ↳ Nest under {nestTargetTitle}
              </button>
            )}
            {mutualRelations > 0 && (
              <p className="mb-2 text-xs text-muted">
                ↔ {mutualRelations} {t(locale, "relationsHeading")}
              </p>
            )}
          </details>
        )}
        <section className="db-peek-content">
          <PeekBody saved={saved} key={row.id} pageId={row.id} workspaceId={workspaceId}
            workspaceSlug={workspaceSlug} locale={locale} editable={editable} onReady={setAccess} />
        </section>
      </aside>
  );

  if (centered) return (
    <Dialog open={visible} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent insideFloatingHost className="db-center-window" overlayClassName="db-center-overlay" data-center-peek="" aria-describedby={undefined}
        onOpenAutoFocus={event => { event.preventDefault(); focusRow(); }}
        onCloseAutoFocus={event => {
          if (!visible) onExited?.();
          if (!onReturnFocus) return;
          event.preventDefault();
          onReturnFocus(row.id);
        }}
        onEscapeKeyDown={event => {
          if (event.isComposing || document.querySelector(".page-find, [role=listbox], [role=menu]") ||
              panelRef.current?.querySelector('[data-writing=true], [data-block-selected]:not([data-block-selected="0"])')) {
            event.preventDefault();
          }
        }}>
        <Title className="sr-only">{row.title || t(locale, "untitled")}</Title>
        {panel}
      </DialogContent>
    </Dialog>
  );
  if (slot) return createPortal(
    <FloatingHostProvider>
      <RowSplit locale={locale} visible={visible}>{panel}</RowSplit>
    </FloatingHostProvider>, slot,
  );
  return (
    <FloatingHostProvider>
      <button type="button" tabIndex={-1} aria-hidden="true"
        data-testid="peek-scrim" data-db-backdrop="" onClick={onClose}
        className={cn("focus-ring", peekScrimClass())} style={peekScrimStyle(entered)} />
      {panel}
    </FloatingHostProvider>
  );
}

function RowSplit({ children, locale, visible }: { children: ReactNode; locale: string; visible: boolean }) {
  const { outer, handle, width } = useSplitPane(locale);
  return <section ref={outer} className="row-peek-split" inert={!visible} data-visible={visible} style={{ width: width + "%" }}>
    {handle}
    {children}
  </section>;
}
