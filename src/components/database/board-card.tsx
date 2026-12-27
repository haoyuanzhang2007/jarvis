"use client";

import { DiscussionCount, RowMenuTrigger } from "./row-discussions";

import Link from "next/link";
import { Pencil, X } from "lucide-react";
import { useState, type PointerEvent, type KeyboardEvent } from "react";
import { PageGlyph } from "@/components/page-glyph";
import { Popover, PopoverContent, PopoverClose, PopoverTrigger } from "@/components/ui/popover";
import type { ViewConfig } from "@/lib/database-query";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { CardField } from "./card-field";
import { CardPreview } from "./card-preview";
import { rowMotionClass, rowMotionStyle, type RowMotionState } from "./group-motion";
import { optionEdge, type DBRow, type DBProperty } from "./database-types";
import { Cell, PropertyGlyph } from "./view-parts";
import { boardCardClass } from "./view-renderers-helpers";

export type BoardPresentation = {
  workspaceSlug: string;
  workspaceId: string;
  config: ViewConfig;
  locale: string;
  fields: DBProperty[];
  editable: boolean;
  canEditField?: (row: DBRow, field: DBProperty) => boolean;
  setValue: (rowId: string, propertyId: string, value: unknown) => void;
  valueFor: (row: DBRow, propertyId: string) => unknown;
  computedFor?: (row: DBRow, property: DBProperty) => string | undefined;
  peopleOptions?: { id: string; name: string }[];
  relationOptionsFor?: (propertyId: string) => { id: string; title: string; icon: string | null }[];
  onChange?: (patch: Partial<ViewConfig>) => void;
  preview?: string;
  automatic?: string;
};

export function BoardCard({
  row, motion, color, panel, draggable, dragging, settling, start, keys, flipId,
}: {
  row: DBRow;
  motion: RowMotionState;
  color?: string | null;
  panel: BoardPresentation;
  draggable: boolean;
  dragging: boolean;
  settling: boolean;
  start: (event: PointerEvent<HTMLElement>) => void;
  keys: (event: KeyboardEvent) => void;
  flipId: string;
}) {
  const { config, locale, fields, editable, valueFor, computedFor, onChange } = panel;
  const gallery = config.gallery ?? {};
  const title = row.title || t(locale, "untitled");
  const canEdit = editable && !row.locked && motion !== "leave";
  return (
    <article data-row-card={row.id} data-flip-id={flipId} data-motion={motion} data-dragging={dragging || undefined}
      className={cn("db-board-card", boardCardClass({ dragging, settling }), rowMotionClass(motion))}
      style={{ ...(color ? { borderInlineStart: `3px solid ${optionEdge(color)}` } : {}), ...rowMotionStyle(motion) }}
      data-movable={draggable && canEdit || undefined}
      onPointerDown={event => {
        if (!draggable || !canEdit || (event.target as Element).closest("button, input, textarea, .document-cover-wrap[data-active]")) return;
        start(event);
      }}>
      <CardPreview row={row} valueFor={valueFor} gallery={gallery} compact
        source={panel.preview ? "property" : gallery.source ?? "none"}
        locale={locale} fit={!!gallery.fit} automatic={panel.automatic} coverId={panel.preview}
        onChange={onChange ? patch => onChange({ gallery: { ...gallery, ...patch } }) : undefined} />
      <div className="db-board-copy">
        <Link prefetch={false} className="db-board-title" href={`/w/${panel.workspaceSlug}/${row.id}`}
          aria-label={title} draggable={false} onKeyDown={keys} tabIndex={motion === "leave" ? -1 : undefined}>
          {!gallery.hideTitle && !gallery.hideIcon && row.icon && <PageGlyph icon={row.icon} />}
          <span className={gallery.hideTitle ? "sr-only" : undefined}>{title}</span>
        </Link>
        <dl>
          {fields.filter(p => p.id !== panel.preview).map(p => (
            <CardField key={p.id} property={p} value={valueFor(row, p.id)} computed={computedFor?.(row, p)} />
          ))}
        </dl>
        <DiscussionCount row={row} locale={locale}/>
      </div>
      <RowMenuTrigger row={row} locale={locale}/>
      {canEdit && <BoardEditor row={row} title={title} panel={panel} />}
    </article>
  );
}

// An initial board can have dozens of visible edit buttons. Only the one
// the user activates needs a positioning context, focus scope and cells.
function BoardEditor({ row, title, panel }: { row: DBRow; title: string; panel: BoardPresentation }) {
  const [mounted, mount] = useState(false);
  const { fields, locale } = panel;
  const editable = (p: DBProperty) =>
    p.type !== "BUTTON" && p.type !== "AI_AUTOFILL" && (panel.canEditField?.(row, p) ?? true);
  if (!fields.some(editable)) return null;

  const label = (locale.startsWith("zh") ? "编辑属性" : "Edit properties") + " · " + title;
  const button = (
    <button type="button" className="db-board-edit db-tool focus-ring" title={label}
      aria-label={label} aria-haspopup="dialog"
      {...(mounted ? {} : { "aria-expanded": false, onClick: () => mount(true) })}>
      <Pencil />
    </button>
  );
  if (!mounted) return button;
  return (
    <Popover defaultOpen>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent className="db-board-fields scrollbar-thin" align="end" aria-label={label}>
        <div className="db-settings-head">
          <strong className="truncate">{title}</strong>
          <PopoverClose className="ms-auto db-tool focus-ring" aria-label={t(locale, "close")}><X /></PopoverClose>
        </div>
        {fields.filter(editable).map(property => (
          <BoardField key={property.id} row={row} property={property} panel={panel} />
        ))}
      </PopoverContent>
    </Popover>
  );
}

function BoardField({ row, property, panel }: { row: DBRow; property: DBProperty; panel: BoardPresentation }) {
  return (
    <div className="db-board-field">
      <span title={property.name}><PropertyGlyph type={property.type} /><span className="truncate">{property.name}</span></span>
      <Cell property={property} locale={panel.locale} workspaceId={panel.workspaceId} editable
        peopleOptions={panel.peopleOptions} relationOptions={panel.relationOptionsFor?.(property.id)}
        value={panel.valueFor(row, property.id)} computed={panel.computedFor?.(row, property)}
        onChange={value => panel.setValue(row.id, property.id, value)} />
    </div>
  );
}
