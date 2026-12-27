"use client";

import { useSlotMove } from "./use-pointer-move";

import { useRef, useState, type ReactNode } from "react";
import { ChevronRight, Eye, EyeOff, GripVertical, LockKeyhole, Search, X } from "lucide-react";
import { PopoverContent, PopoverClose } from "@/components/ui/popover";
import { reorderColumns, toggleColumnVisibility, type ColumnLayout } from "@/lib/column-layout";
import { useFlipList } from "@/lib/layout-shift";
import { propertyTypeLabel } from "@/lib/property-catalog";
import { t } from "@/lib/i18n";
import type { DBProperty } from "./database-types";
import { PropertyGlyph } from "./view-parts";

export function PropertyVisibility({
  properties, layout, locale, onLayout, children,
}: {
  properties: DBProperty[];
  layout: ColumnLayout;
  locale: string;
  onLayout: (value: ColumnLayout) => void;
  children?: ReactNode;
}) {
  const zh = locale.startsWith("zh");
  const [query, setQuery] = useState("");
  const [announce, setAnnounce] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const title = zh ? "属性可见性" : "Property visibility";
  const primary = properties.find(p => p.config?.primary) ?? properties[0];
  const byId = new Map(properties.map(p => [p.id, p]));
  const secondary = layout.order.filter(id => byId.has(id) && id !== primary?.id);
  const visible = secondary.filter(id => !layout.hidden[id]);
  const hidden = secondary.filter(id => layout.hidden[id]);
  const matched = (id: string) => byId.get(id)?.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const shown = (primary ? [primary.id, ...visible] : visible).filter(matched);
  const other = hidden.filter(matched);
  useFlipList(list, [shown.join(), other.join()]);

  const move = (from: string, to?: string) => {
    if (!to || !visible.includes(from) || !visible.includes(to) || from === to) return;
    onLayout(reorderColumns(layout, from, to));
    const index = visible.indexOf(to) + 1;
    setAnnounce(zh ? `已移至第 ${index} 项` : `Moved to ${index} of ${visible.length}`);
  };
  const { drag, over, grab } = useSlotMove(list, ".db-visibility-field", visible, move);
  const group = (ids: string[], isVisible: boolean) => {
    if (!ids.length) return null;
    const toggleIds = ids.filter(id => id !== primary?.id);
    const groupName = isVisible ? zh ? "在视图中显示" : "Shown in view" : zh ? "在视图中隐藏" : "Hidden in view";
    return (
      <section aria-label={groupName}>
        <header>
          <span>{groupName}</span>
          {!!toggleIds.length && <button type="button" className="focus-ring" onClick={() => {
            const next = { ...layout.hidden };
            for (const id of toggleIds) {
              if (isVisible) next[id] = true;
              else delete next[id];
            }
            onLayout({ ...layout, hidden: next });
          }}>{isVisible ? zh ? "全部隐藏" : "Hide all" : zh ? "全部显示" : "Show all"}</button>}
        </header>
        {ids.map(id => {
          const property = byId.get(id)!;
          const pinned = id === primary?.id;
          const movable = isVisible && !pinned && !query && visible.length > 1;
          const index = visible.indexOf(id);
          const toggle = isVisible ? zh ? "隐藏" : "Hide" : zh ? "显示" : "Show";
          const Icon = pinned ? LockKeyhole : isVisible ? Eye : EyeOff;
          return (
            <div key={id} className="db-visibility-field" data-flip-id={id}
              data-drag={drag === id || undefined}
              data-drop={over === id && drag !== id ? (visible.indexOf(drag) < index ? "after" : "before") : undefined}
              >
              {movable ? (
                <button type="button" className="db-visibility-grip focus-ring"
                  aria-label={`${zh ? "移动属性" : "Move property"} ${property.name}`}
                  title={zh ? "拖动排序 · ⌥↑↓" : "Drag to reorder · ⌥↑↓"}
                  onKeyDown={event => {
                    if (!event.altKey || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    move(id, visible[index + (event.key === "ArrowDown" ? 1 : -1)]);
                  }}
                  onPointerDown={event => grab(event, id)}><GripVertical /></button>
              ) : <span className="db-visibility-indent" />}
              <button type="button" className="focus-ring db-visibility-toggle" disabled={pinned}
                title={pinned ? zh ? "标题始终显示" : "The title is always visible" : propertyTypeLabel(property.type, locale)}
                aria-label={pinned ? property.name : `${toggle} ${property.name}`} aria-pressed={isVisible}
                onClick={() => onLayout(toggleColumnVisibility(layout, id))}>
                <PropertyGlyph type={property.type} />
                <span className="truncate">{property.name}</span>
                <Icon className="ms-auto" />
              </button>
            </div>
          );
        })}
      </section>
    );
  };
  return (
    <PopoverContent align="end" className="db-visibility" data-testid="db-properties-popover" aria-label={title}
      onOpenAutoFocus={event => {
        event.preventDefault();
        const node = event.currentTarget as HTMLElement;
        (node.querySelector("input") ?? node).focus({ preventScroll: true });
      }}>
      <div className="db-settings-head">
        <strong>{title}</strong>
        <PopoverClose className="ms-auto db-tool focus-ring" aria-label={t(locale, "close")}><X /></PopoverClose>
      </div>
      {properties.length > 5 && (
        <label className="db-visibility-search">
          <Search />
          <input type="search" value={query} placeholder={zh ? "搜索属性…" : "Search properties…"}
            aria-label={zh ? "搜索属性" : "Search properties"} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape" && query) {
                event.preventDefault();
                event.stopPropagation();
                setQuery("");
              }
            }} />
        </label>
      )}
      <div ref={list} className="db-visibility-scroll scrollbar-thin">
        {group(shown, true)}
        {group(other, false)}
        {!(shown.length + other.length) && <p className="p-3 text-sm text-muted">{zh ? "无匹配属性" : "No matching properties"}</p>}
        {children && !query && (
          <details>
            <summary className="focus-ring"><ChevronRight />{zh ? "列宽与冻结" : "Column widths & freezing"}</summary>
            {children}
          </details>
        )}
      </div>
      <span className="sr-only" aria-live="polite">{announce}</span>
    </PopoverContent>
  );
}
