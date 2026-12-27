"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, Crosshair, MapPin, Pencil, Search, X } from "lucide-react";
import { formatGeo, parseGeo, type GeoValue } from "@/lib/geo";
import {
  editedPlace,
  findCities,
  loadCities,
  pastedPlace,
  type City,
} from "@/lib/map-places";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

/** Clicking a result commits one cell. Typing, tabbing through coordinates
 * or dismissing the popover never writes a partial address. */
export function PlacePicker({
  current,
  locale,
  commit,
  onMap,
  disabled = false,
}: {
  current: GeoValue | null;
  locale: string;
  disabled?: boolean;
  commit: (next: GeoValue | null) => void;
  onMap?: () => void;
}) {
  const zh = locale.startsWith("zh");
  const list = useId();
  const [cities, setCities] = useState<City[]>();
  const [missing, setMissing] = useState(false);
  const [manual, setManual] = useState(false);
  const [query, setQuery] = useState("");
  const [label, setLabel] = useState(current?.label ?? "");
  const [lat, setLat] = useState(current ? String(current.lat) : "");
  const [lng, setLng] = useState(current ? String(current.lng) : "");
  const [active, setActive] = useState(0);
  const options = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    void loadCities().then(
      (result) => {
        if (alive) setCities(result);
      },
      () => {
        if (alive) setMissing(true);
      },
    );
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    options.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const matched = pastedPlace(query);
  const results = matched
    ? [{ value: matched, detail: zh ? "坐标" : "Coordinates" }]
    : cities
      ? findCities(cities, query, zh)
      : [];
  const draft = editedPlace(lat, lng, label);
  const search = zh
    ? "查找地点或粘贴坐标…"
    : "Search a place or paste coordinates…";
  const edit = (point: GeoValue | null) => {
    setLat(point ? String(point.lat) : "");
    setLng(point ? String(point.lng) : "");
    setLabel(
      point?.label ?? (matched || query.includes("://") ? "" : query.trim()),
    );
    setManual(true);
  };
  return (
    <div className="place-picker">
      {manual ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (draft && !disabled) commit(draft);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              event.preventDefault();
              setManual(false);
            }
          }}
        >
          <input
            autoFocus
            type="text"
            aria-label={zh ? "地点名称" : "Place name"}
            maxLength={500}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={zh ? "名称或地址" : "Name or address"}
          />
          <div className="place-coordinates">
            <label>
              {zh ? "纬度" : "Latitude"}
              <input
                type="text"
                maxLength={24}
                inputMode="decimal"
                placeholder="−90 … 90"
                value={lat}
                onChange={(e) => setLat(e.target.value)}
              />
            </label>
            <label>
              {zh ? "经度" : "Longitude"}
              <input
                type="text"
                maxLength={24}
                inputMode="decimal"
                placeholder="−180 … 180"
                value={lng}
                onChange={(e) => setLng(e.target.value)}
              />
            </label>
          </div>
          {lat && lng && !draft && (
            <p role="alert">
              {zh
                ? "请输入有效的纬度和经度。"
                : "Check latitude and longitude."}
            </p>
          )}
          <div className="place-edit-actions">
            <button
              type="button"
              className="focus-ring"
              onClick={() => setManual(false)}
            >
              {zh ? "返回" : "Back"}
            </button>
            <button
              type="submit"
              className="focus-ring"
              disabled={!draft || disabled}
            >
              {zh ? "完成" : "Done"}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="place-query">
            <Search aria-hidden />
            <input
              autoFocus
              role="combobox"
              aria-autocomplete="list"
              aria-controls={list}
              aria-expanded={!!results.length}
              aria-label={search}
              placeholder={search}
              aria-activedescendant={
                results[active] ? list + active : undefined
              }
              value={query}
              maxLength={2048}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229)
                  return;
                const { key } = event;
                if (key === "Enter") {
                  event.preventDefault();
                  if (!disabled && results[active])
                    commit(results[active].value);
                } else if (
                  (key === "ArrowUp" || key === "ArrowDown") &&
                  results.length
                ) {
                  event.preventDefault();
                  setActive(
                    (i) =>
                      (i + results.length + (key === "ArrowUp" ? -1 : 1)) %
                      results.length,
                  );
                }
              }}
            />
          </div>
          <div
            id={list}
            role="listbox"
            ref={options}
            aria-label={zh ? "地点" : "Places"}
            className="place-results scrollbar-thin"
          >
            {results.map(({ value, detail }, index) => (
              <button
                key={index}
                id={list + index}
                disabled={disabled}
                role="option"
                aria-selected={index === active}
                type="button"
                onPointerMove={() => setActive(index)}
                className="focus-ring"
                onClick={() => commit(value)}
              >
                <MapPin aria-hidden />
                <span>
                  <strong>{value.label || formatGeo(value)}</strong>
                  <small>{detail}</small>
                </span>
                {current &&
                  current.lat === value.lat &&
                  current.lng === value.lng && <Check className="ms-auto" />}
              </button>
            ))}
          </div>
          {query.trim() && !results.length && (
            <p role="status">
              {missing
                ? zh
                  ? "无法载入地点库，请使用坐标。"
                  : "Place index unavailable. Enter coordinates."
                : !cities
                  ? zh
                    ? "正在查找…"
                    : "Searching…"
                  : zh
                    ? "离线未找到。请粘贴坐标或含经纬度的地图链接。"
                    : "No offline match. Paste coordinates or a map link with coordinates."}
            </p>
          )}
          <div className="place-tools">
            {!query && current && (
              <button
                type="button"
                className="focus-ring"
                onClick={() => edit(current)}
              >
                <Pencil />
                <span>
                  <strong>
                    {current.label || (zh ? "修改地点" : "Edit place")}
                  </strong>
                  <small>{formatGeo(current)}</small>
                </span>
              </button>
            )}
            <button
              className="focus-ring"
              type="button"
              onClick={() => edit(matched ?? null)}
            >
              <MapPin />
              {zh ? "输入名称和坐标" : "Enter name and coordinates"}
            </button>
            {onMap && (
              <button className="focus-ring" type="button" onClick={onMap}>
                <Crosshair />
                {zh ? "在地图上选择" : "Pick on map"}
              </button>
            )}
            {current && (
              <button
                className="focus-ring"
                type="button"
                disabled={disabled}
                onClick={() => commit(null)}
              >
                <X />
                {zh ? "清除地点" : "Clear place"}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function PlaceCell({
  propertyName,
  value,
  editable,
  locale,
  onChange,
}: {
  propertyName: string;
  value: unknown;
  editable: boolean;
  locale: string;
  onChange: (value: unknown) => void;
}) {
  const parsed = parseGeo(value);
  const place = parsed.ok ? parsed.value : null;
  const title = place
    ? (place.label ? place.label + " · " : "") + formatGeo(place)
    : "";
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const display = place?.label || title || (
    <span className="text-muted">—</span>
  );
  if (!editable)
    return (
      <span
        aria-label={propertyName}
        title={title || undefined}
        className="min-w-0 max-w-full truncate"
      >
        {display}
      </span>
    );
  const trigger = (
    <button
      type="button"
      aria-label={propertyName}
      aria-haspopup="dialog"
      {...(!mounted && {
        "aria-expanded": false,
        onClick: () => { setMounted(true); setOpen(true); },
      })}
      title={title || undefined}
      className="focus-ring w-full min-w-0 truncate rounded-control text-left hover:bg-surface-2"
    >
      {display}
    </button>
  );
  if (!mounted) return trigger;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        className="db-place-popup"
        aria-label={propertyName}
        collisionPadding={12}
      >
        <PlacePicker
          current={place}
          locale={locale}
          commit={(next) => {
            setOpen(false);
            onChange(next);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
