"use client";

import { useState } from "react";
import {
  ChevronLeft,
  CornerUpRight,
  MapPin,
  MapPinOff,
  MessageSquare,
  Pencil,
  Search,
} from "lucide-react";
import { PageGlyph } from "@/components/page-glyph";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { formatGeo, parseGeo, type GeoValue } from "@/lib/geo";
import { MAX_PINS, type MapPin as Pin } from "@/lib/map-view";
import { CardPreview } from "./card-preview";
import type { DBRow } from "./database-types";
import { PlacePicker } from "./place-cell";

export function placeCell(row: DBRow, fieldId: string) {
  return (
    row.propertyValues.find((v) => v.propertyId === fieldId)?.value ?? null
  );
}

export function PinCard({ pin, locale }: { pin: Pin<DBRow>; locale: string }) {
  const { row, place } = pin;
  const title = row.title || (locale.startsWith("zh") ? "无标题" : "Untitled");
  return (
    <>
      <div className="map-pin-data">
        <PageGlyph icon={row.icon} />
        <small>{place.label || formatGeo(place)}</small>
        <strong>{title}</strong>
      </div>
      {(row.coverUrl || row.preview?.image) && (
        <CardPreview
          row={row}
          locale={locale}
          gallery={{}}
          source="auto"
          valueFor={placeCell}
          fit={false}
          compact
          aspect="3 / 1"
        />
      )}
    </>
  );
}

export type MapActions = {
  fieldId: string;
  locale: string;
  open: (row: DBRow) => void;
  comment: (row: DBRow) => void;
  change?: (row: DBRow, place: GeoValue | null) => void;
  pick: (row: DBRow) => void;
};

type Section = { label: string; rows: DBRow[] };
export function MapRecords({
  actions,
  sections,
  close,
  initial,
}: {
  actions: MapActions;
  sections: Section[];
  close: () => void;
  initial?: DBRow;
}) {
  const { locale, fieldId, change } = actions;
  const zh = locale.startsWith("zh");
  const [editing, setEditing] = useState(initial);
  const [query, setQuery] = useState("");
  const term = query.trim().toLocaleLowerCase();
  const title = (row: DBRow) => row.title || (zh ? "无标题" : "Untitled");
  const comment = (row: DBRow) => {
    const label = (zh ? "评论" : "Comment") + " · " + title(row);
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        className="map-comment focus-ring"
        onClick={() => {
          close();
          requestAnimationFrame(() => actions.comment(row));
        }}
      >
        <MessageSquare aria-hidden />
        {!!row.discussionCount && <span>{row.discussionCount}</span>}
      </button>
    );
  };
  if (editing && change && !editing.locked) {
    const saved = parseGeo(placeCell(editing, fieldId));
    return (
      <>
        <div className="map-menu-header">
          {!initial && (
            <button
              type="button"
              aria-label={zh ? "返回" : "Back"}
              className="focus-ring"
              onClick={() => setEditing(undefined)}
            >
              <ChevronLeft />
            </button>
          )}
          <PageGlyph icon={editing.icon} />
          <span>{title(editing)}</span>
          {comment(editing)}
          <button
            type="button"
            aria-label={zh ? "打开页面" : "Open page"}
            className="ms-auto focus-ring"
            onClick={() => {
              close();
              actions.open(editing);
            }}
          >
            <CornerUpRight />
          </button>
        </div>
        <PlacePicker
          locale={locale}
          current={saved.ok ? saved.value : null}
          commit={(point) => {
            close();
            change(editing, point);
          }}
          onMap={() => {
            close();
            actions.pick(editing);
          }}
        />
      </>
    );
  }
  const list = sections
    .map((section) => ({
      ...section,
      rows: section.rows.filter((row) => {
        if (!term || title(row).toLocaleLowerCase().includes(term)) return true;
        const current = parseGeo(placeCell(row, fieldId));
        return (
          current.ok &&
          !!current.value.label?.toLocaleLowerCase().includes(term)
        );
      }),
    }))
    .filter((section) => section.rows.length);
  const showSearch = sections.reduce((n, s) => n + s.rows.length, 0) > 6;
  return (
    <>
      {showSearch && (
        <label className="place-query">
          <Search />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={zh ? "查找页面" : "Find a page"}
            placeholder={zh ? "查找页面…" : "Find a page…"}
          />
        </label>
      )}
      <div className="map-row-list scrollbar-thin">
        {list.map(({ label, rows }) => (
          <div key={label}>
            <h4>{label}</h4>
            {rows.map((row) => {
              const point = parseGeo(placeCell(row, fieldId));
              const editable = !!change && !row.locked;
              const modify =
                (point.ok
                  ? zh
                    ? "编辑地点"
                    : "Edit place"
                  : zh
                    ? "添加地点"
                    : "Add place") +
                " · " +
                title(row);
              const open = () => {
                close();
                actions.open(row);
              };
              return (
                <div className="map-menu-row" key={row.id}>
                  <button
                    type="button"
                    className="focus-ring"
                    onClick={() =>
                      editable && !point.ok ? setEditing(row) : open()
                    }
                  >
                    <PageGlyph icon={row.icon} />
                    <span>
                      {title(row)}
                      {point.ok && (
                        <small>
                          {point.value.label || formatGeo(point.value)}
                        </small>
                      )}
                    </span>
                  </button>
                  {comment(row)}
                  {editable &&
                    (point.ok ? (
                      <button
                        type="button"
                        onClick={() => setEditing(row)}
                        className="focus-ring"
                        title={modify}
                        aria-label={modify}
                      >
                        <Pencil />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={open}
                        className="focus-ring"
                        aria-label={(zh ? "打开" : "Open") + " · " + title(row)}
                      >
                        <CornerUpRight />
                      </button>
                    ))}
                </div>
              );
            })}
          </div>
        ))}
        {!list.length && <p>{zh ? "没有匹配的页面" : "No matching pages"}</p>}
      </div>
    </>
  );
}

export function MapIndex({
  actions,
  missing,
  extra,
  pins,
}: {
  actions: MapActions;
  missing: DBRow[];
  extra: DBRow[];
  pins: Pin<DBRow>[];
}) {
  const zh = actions.locale.startsWith("zh");
  const [open, setOpen] = useState(false);
  const count = missing.length;
  const label = count
    ? zh
      ? count + " 个页面没有地点"
      : count + " without a place"
    : extra.length
      ? zh
        ? "仅显示前 " + MAX_PINS + " 个地点"
        : "First " + MAX_PINS + " pins shown"
      : zh
        ? "所有地点"
        : "All places";
  if (!pins.length && !count) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="focus-ring map-index map-control"
          data-empty={count > 0 || extra.length > 0 || undefined}
          aria-label={label}
          title={label}
        >
          {count ? <MapPinOff /> : <MapPin />}
          {(count > 0 || extra.length > 0) && <span>{label}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="db-place-popup"
        aria-label={label}
        collisionPadding={12}
      >
        <MapRecords
          actions={actions}
          close={() => setOpen(false)}
          sections={[
            { label: zh ? "没有地点" : "Without a place", rows: missing },
            {
              label: zh
                ? "已达到 " + MAX_PINS + " 个图钉上限"
                : "Beyond the " + MAX_PINS + " pin limit",
              rows: extra,
            },
            { label: zh ? "地图上" : "On map", rows: pins.map((p) => p.row) },
          ]}
        />
      </PopoverContent>
    </Popover>
  );
}
