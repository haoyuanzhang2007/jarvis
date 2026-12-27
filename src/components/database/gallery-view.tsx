/**
 * Gallery layout for the database surface.
 *
 * Extracted from ./view-renderers; the public import path stays stable through
 * that module's re-export. Cover/preview resolution and card sizing live here.
 */
"use client";

import { DiscussionCount, RowMenuTrigger } from "./row-discussions";

import { WindowedCards } from "./windowed-rows";
import { useSlotMove } from "./use-pointer-move";

import { CardPreview } from "./card-preview";
import { useFlipList } from "@/lib/layout-shift";
import { moveGalleryCard, type GalleryLayout } from "@/lib/gallery-layout";
import { CardField } from "./card-field";
import { rowIdsKey, rowMotionStyle } from "./group-motion";
import { PageGlyph } from "@/components/page-glyph";
import { useRef, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { t } from "@/lib/i18n";
import { formatCell, type QueryProperty } from "@/lib/database-query";
import type { CardSizeName } from "@/lib/view-presets";
import {
  parsePreviewConfig,
  resolveCardPreview as resolveGalleryPreview,
  type GalleryPropertyLike,
  type PreviewConfig,
  type ResolvedCardPreview,
} from "@/lib/gallery-preview";
import { type DBProperty, type DBRow } from "@/components/database/database-types";

import { useRowPresence, gallerySkeletonCards, propertyPlacements } from "./view-renderers-helpers";
export * from "./view-renderers-helpers";

export { TableView } from "./table-view";

export { ListView } from "./list-view";

export function PropertyPanel({
  properties,
  layout,
  values,
  computedFor,
}: {
  properties: DBProperty[];
  /** Persisted legacy `PropertyLayout` (array-of-columns JSON) — untrusted. */
  layout?: unknown;
  /** Resolve a property's stored value. */
  values: (propertyId: string) => unknown;
  /** Optional computed display that wins over the stored value. */
  computedFor?: (property: DBProperty) => string | undefined;
}) {
  const placements = propertyPlacements(layout, properties);
  const hasSecondColumn = placements.some((placement) => placement.column === 1);
  const byId = new Map(properties.map((property) => [property.id, property]));
  return (
    <div
      data-testid="property-panel"
      className="grid gap-x-6 gap-y-2"
      style={{ gridTemplateColumns: `repeat(${hasSecondColumn ? 2 : 1}, minmax(0, 1fr))` }}
    >
      {placements.map((placement) => {
        const property = byId.get(placement.propertyId);
        if (!property) return null;
        const displayed =
          computedFor?.(property) ??
          formatCell(values(property.id), property as unknown as QueryProperty);
        return (
          <div
            key={placement.propertyId}
            data-testid={`property-${property.name}`}
            data-column={placement.column}
            className="flex items-center justify-between gap-2 text-sm"
            style={placement.span === 2 ? { gridColumn: "1 / -1" } : undefined}
          >
            <span className="truncate text-muted">{property.name}</span>
            <span className="truncate">{displayed || "—"}</span>
          </div>
        );
      })}
    </div>
  );
}

export { BoardView } from "./board-view";

function isPlainConfig(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A gallery card's resolved preview plus whether the engine path is active. */
export type GalleryPreviewPlan = {
  /** True when the view carries a usable preview config. */
  active: boolean;
  /** The canonical config handed to `resolveCardPreview`. */
  config: PreviewConfig;
};

/**
 * Map a gallery view's persisted preview config onto `@/lib/gallery-preview`'s
 * `PreviewConfig`. The persisted `previewPropertyId` (the settings popover's
 * cover choice) becomes the engine's `coverPropertyId`, and any richer
 * `previewConfig` object is parsed (`parsePreviewConfig`) so malformed stored
 * JSON falls back to the engine defaults instead of throwing.
 *
 * `active` is false only when the view has no preview config at all, so an
 * unconfigured gallery keeps rendering through `@/lib/view-presets`.
 */
export function galleryPreviewPlan(
  previewPropertyId: string | null | undefined,
  previewConfig?: unknown,
): GalleryPreviewPlan {
  const base = isPlainConfig(previewConfig) ? previewConfig : {};
  const withCover = previewPropertyId
    ? { ...base, coverPropertyId: previewPropertyId }
    : base;
  const parsed = parsePreviewConfig(withCover);
  // A malformed richer config must not lose an otherwise valid cover choice.
  const config: PreviewConfig = parsed.ok
    ? parsed.config
    : {
        fit: "cover",
        ...(previewPropertyId ? { coverPropertyId: previewPropertyId } : {}),
      };
  const active = Boolean(
    config.coverPropertyId ||
      config.contentPropertyId ||
      (config.showProperties && config.showProperties.length > 0),
  );
  return { active, config };
}

/**
 * Resolve one card through the gallery-preview engine. Kept as a named helper
 * so the config ⇄ engine mapping is testable without rendering the component.
 */
export function resolveGalleryCard(
  row: DBRow,
  plan: GalleryPreviewPlan,
  properties: readonly GalleryPropertyLike[],
): ResolvedCardPreview {
  return resolveGalleryPreview(row, plan.config, { properties });
}

export function GalleryView({
  locale, workspaceSlug, properties, rows, primary, valueFor, computedFor,
  cardSize = "medium", previewPropertyId, previewConfig, loading = false,
  onAddRow, gallery = {}, hidden, onGalleryChange, manualOrder = false,
}: {
  locale: string;
  workspaceSlug: string;
  properties: DBProperty[];
  rows: DBRow[];
  primary: DBProperty | null;
  valueFor: (row: DBRow, propertyId: string) => unknown;
  computedFor?: (row: DBRow, property: DBProperty) => string | undefined;
  cardSize?: CardSizeName;
  previewPropertyId?: string | null;
  previewConfig?: unknown;
  loading?: boolean;
  onAddRow?: () => void;
  gallery?: GalleryLayout;
  hidden?: Record<string, boolean>;
  onGalleryChange?: (patch: GalleryLayout) => void;
  manualOrder?: boolean;
}) {
  const zh = locale.startsWith("zh");
  const grid = useRef<HTMLDivElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const motion = useRowPresence(rows, row => row.id);
  const ids = rows.map(row => row.id);
  useFlipList(grid, [rowIdsKey(motion.rows.map(row => row.id)), cardSize]);
  const canMove = !!onGalleryChange && manualOrder && rows.length > 1 && rows.length <= 10000;
  const move = (from: string, to: string) => {
    if (!canMove) return;
    const order = moveGalleryCard(ids, from, to);
    if (order !== ids) {
      onGalleryChange?.({ order });
      const pos = order.indexOf(from) + 1;
      setAnnouncement(zh ? `已移至第 ${pos} 项，共 ${order.length} 项` : `Moved to ${pos} of ${order.length}`);
    }
  };
  const { drag, over: target, grab } = useSlotMove(grid, ".db-gallery-card", ids, move);
  const previewProperties = properties.filter(p => p.id !== primary?.id);
  const plan = galleryPreviewPlan(previewPropertyId, previewConfig);
  const coverId = plan.config.coverPropertyId;
  const automatic = previewProperties.find(p => p.type === "FILES" || p.type === "URL")?.id;
  const source = coverId ? "property" : gallery.source ?? "auto";
  const fit = gallery.fit ?? plan.config.fit === "contain";
  const titleVisible = !gallery.hideTitle && plan.config.showTitle !== false;
  const fields = previewProperties.filter(p => (
    !hidden?.[p.id] && p.id !== coverId &&
    (plan.config.showProperties === undefined || plan.config.showProperties.includes(p.id))
  ));

  if (loading) {
    return (
      <div data-testid="gallery-skeleton" aria-busy="true" className="db-gallery" data-card-size={cardSize}>
        {Array.from({ length: gallerySkeletonCards(cardSize) }, (_, index) => (
          <div className="db-gallery-card" key={index}>
            {source !== "none" && <div className="db-gallery-banner notion-skeleton" />}
            <div className="db-gallery-body">
              <span className="notion-skeleton block h-4 w-3/4 rounded-sm" />
              <span className="notion-skeleton block h-4 w-1/2 rounded-sm" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div ref={grid} className="db-gallery" data-card-size={cardSize}
      data-wrap={gallery.wrap || undefined}
      data-testid={rows.length ? "gallery" : "gallery-empty"}
      >
      <WindowedCards kind="gallery" rows={motion.rows} moving={drag}
        estimate={source === "none" ? 140 : 300} render={(row, index) => {
        const card = plan.active ? resolveGalleryCard(row, plan, previewProperties) : null;
        const title = row.title || t(locale, "untitled");
        const state = motion.stateOf(row.id);
        const moving = !!drag && drag !== row.id && target === row.id;

        return (
          <div key={row.id} data-row-card={row.id}
            className="db-gallery-card group"
            style={rowMotionStyle(state)}
            data-motion={state} data-flip-id={row.id}
            data-dragging={drag === row.id || undefined}
            data-drop={moving ? (index > ids.indexOf(drag) ? "after" : "before") : undefined}
            onPointerDown={event => {
              const el = event.target as Element;
              if (!canMove || !event.currentTarget.contains(el) ||
                  el.closest("button, input, .document-cover-wrap[data-active]")) return;
              grab(event, row.id);
            }}>
            <CardPreview row={row} locale={locale} gallery={gallery} source={source} fit={fit}
              valueFor={valueFor} coverId={coverId} automatic={automatic} onChange={onGalleryChange}
              aspect={card?.cover?.aspect} />
            <Link prefetch={false}
              href={`/w/${workspaceSlug}/${row.id}`}
              aria-label={titleVisible ? undefined : title}
              tabIndex={state === "leave" ? -1 : undefined}
              className="db-gallery-body"
              draggable={false}
              onKeyDown={event => {
                if (!canMove || !event.altKey || event.ctrlKey || event.metaKey || !event.key.startsWith("Arrow")) return;
                event.preventDefault();
                event.stopPropagation();
                const columns = grid.current ? getComputedStyle(grid.current).gridTemplateColumns.split(" ").length : 1;
                const rtl = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
                const step = event.key === "ArrowUp" ? -columns : event.key === "ArrowDown" ? columns :
                  event.key === "ArrowLeft" ? -rtl : rtl;
                const to = ids[index + step];
                if (to) move(row.id, to);
              }}>
              {titleVisible && (
                <p className="db-gallery-title">
                  {!gallery.hideIcon && row.icon && <PageGlyph icon={row.icon} />}
                  <span>{title}</span>
                </p>
              )}
              {card?.excerpt && <p data-testid="gallery-excerpt" className="line-clamp-2 text-xs text-muted">{card.excerpt.text}</p>}
              <dl data-testid={card?.badges.length ? "gallery-badges" : undefined}>
                {fields.map(p => (
                  <CardField gallery key={p.id} property={p} value={valueFor(row, p.id)} computed={computedFor?.(row, p)} />
                ))}
              </dl>
            </Link>
            <DiscussionCount row={row} locale={locale}/>
            <RowMenuTrigger row={row} locale={locale}/>
          </div>
        );
      }} />
      {onAddRow ? (
        <button type="button" data-testid="gallery-add-row" className="db-gallery-new focus-ring" onClick={onAddRow}>
          <Plus size={17} strokeWidth={1.7} aria-hidden />{t(locale, "newPage")}
        </button>
      ) : !rows.length && <p className="p-3 text-sm text-muted">{t(locale, "noCardsYet")}</p>}
      <span className="sr-only" role="status">{announcement}</span>
    </div>
  );
}
