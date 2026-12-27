"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useTransition,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { openRecordDiscussion } from "./row-discussions";
import { Layers, MapPin, Maximize, Minus, Plus, X } from "lucide-react";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import type { CellDelta } from "@/lib/bulk-cells";
import { formatGeo, normalizeGeo, parseGeo, type GeoValue } from "@/lib/geo";
import { mapField, mapPins, type MapPin as Pin } from "@/lib/map-view";
import {
  clamp,
  fitPlaces,
  fromScreen,
  moveMap,
  pinGroups,
  tweenCamera,
  unproject,
  zoomAt,
  type Camera,
  type MapSize,
  type Point,
} from "@/lib/map-viewport";
import type { DBProperty, DBRow } from "./database-types";
import { MapCanvas } from "./map-canvas";
import {
  MapIndex,
  MapRecords,
  PinCard,
  placeCell,
  type MapActions,
} from "./map-records";

type Props = {
  properties: DBProperty[];
  placePropertyId?: string;
  rows: DBRow[];
  filterKey: string;
  locale: string;
  onOpen: (row: DBRow) => void;
  onEdit?: (field: DBProperty, changes: CellDelta[]) => Promise<boolean>;
  onCreateField?: () => void;
};
type PlacePin = Pin<DBRow>;
type Group = Point & { items: PlacePin[] };
type Gesture = {
  id: number;
  start: Point;
  origin: Point;
  camera: Camera;
  moved: boolean;
  pin?: PlacePin;
};

function localPoint(
  el: HTMLElement,
  e: { clientX: number; clientY: number },
): Point {
  const rect = el.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function geographic(
  point: Point,
  camera: Camera,
  size: MapSize,
  row: DBRow,
  fieldId: string,
) {
  const location = unproject(fromScreen(point, camera, size));
  const previous = parseGeo(placeCell(row, fieldId));
  return normalizeGeo({
    lat: +location.lat.toFixed(6),
    lng: +location.lng.toFixed(6),
    ...(previous.ok && previous.value.label
      ? { label: previous.value.label }
      : {}),
  });
}

function PinButton({
  group,
  active,
  actions,
  hover,
  openActions,
  down,
  x,
  y,
}: {
  group: Group;
  active: boolean;
  actions: MapActions;
  hover: (id?: string) => void;
  openActions: (open: boolean) => void;
  down: (event: ReactPointerEvent, pin: PlacePin) => void;
  x: number;
  y: number;
}) {
  const items = group.items;
  const { row, place } = items[0];
  const multiple = items.length > 1;
  const editable = !!actions.change && !row.locked;
  const zh = actions.locale.startsWith("zh");
  const name = row.title || (zh ? "无标题" : "Untitled");
  const label = multiple
    ? zh
      ? items.length + " 个页面"
      : items.length + " pages at this location"
    : name + " · " + (place.label || formatGeo(place));
  const menu = () => {
    hover(undefined);
    openActions(true);
  };
  return (
    <Popover open={active} onOpenChange={openActions}>
      <PopoverAnchor asChild>
        <button
          type="button"
          className="map-pin-button focus-ring"
          data-map-row={row.id}
          style={{ left: x, top: y }}
          aria-label={label}
          data-map-control
          aria-haspopup={multiple ? "dialog" : undefined}
          aria-expanded={multiple ? active : undefined}
          onContextMenu={(event) => {
            event.preventDefault();
            menu();
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (
              !multiple &&
              event.shiftKey &&
              (event.metaKey || event.ctrlKey) &&
              event.key.toLowerCase() === "m"
            ) {
              event.preventDefault();
              event.stopPropagation();
              hover(undefined);
              actions.comment(row);
            } else if (
              event.key === "ContextMenu" ||
              (event.key === "F10" && event.shiftKey)
            ) {
              event.preventDefault();
              menu();
            }
          }}
          onPointerDown={(event) => {
            if (!multiple && editable) down(event, items[0]);
          }}
          onPointerEnter={() => hover(row.id)}
          onPointerLeave={() => hover()}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) hover(row.id);
          }}
          onBlur={() => hover()}
          onClick={() => {
            if (multiple) {
              menu();
              return;
            }
            hover(undefined);
            actions.open(row);
          }}
        >
          {multiple ? (
            <span className="map-cluster">{items.length}</span>
          ) : (
            <svg width="20" height="25" viewBox="0 0 20 25" aria-hidden>
              <path
                fill="currentColor"
                d="M10 24.5C9.5 24.5.8 15.2.8 9.9a9.2 9.2 0 1 1 18.4 0c0 5.3-8.7 14.6-9.2 14.6Z"
              />
              <circle fill="white" cx="10" cy="9.9" r="3.35" />
            </svg>
          )}
        </button>
      </PopoverAnchor>
      <PopoverContent
        className="db-place-popup"
        aria-label={label}
        align="center"
        side="top"
        collisionPadding={12}
      >
        <MapRecords
          actions={actions}
          initial={!multiple ? row : undefined}
          close={() => openActions(false)}
          sections={[{ label, rows: items.map((item) => item.row) }]}
        />
      </PopoverContent>
    </Popover>
  );
}

export function MapView({
  rows,
  properties,
  placePropertyId,
  locale,
  onOpen,
  onEdit,
  onCreateField,
  filterKey,
}: Props) {
  const zh = locale.startsWith("zh");
  const field = mapField(properties, placePropertyId);
  const [busy, startEdit] = useTransition();
  const [shown, stage] = useOptimistic(
    rows,
    (current, change: CellDelta & { fieldId: string }) =>
      current.map((row) => {
        if (row.id !== change.rowId) return row;
        const propertyValues = row.propertyValues.filter(
          (cell) => cell.propertyId !== change.fieldId,
        );
        if (change.after !== null)
          propertyValues.push({
            propertyId: change.fieldId,
            value: change.after,
          });
        return { ...row, propertyValues };
      }),
  );
  const { pins, missing, extra } = useMemo(
    () => mapPins(shown, field),
    [shown, field],
  );
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<MapSize>({ width: 0, height: 0 });
  const [streets, setStreets] = useState(false);
  const [manual, setCamera] = useState<Camera>();
  const [menu, setMenu] = useState<string>();
  const [hovered, hover] = useState<string>();
  const [placing, setPlacing] = useState<DBRow>();

  const [drag, setDrag] = useState<Point & { rowId?: string }>();
  const gesture = useRef<Gesture | undefined>(undefined);
  const raf = useRef(0);
  const fit = useMemo(
    () =>
      fitPlaces(
        pins.map((pin) => pin.place),
        size,
        streets ? 13.5 : pins.length > 1 ? 10.5 : 7,
      ),
    [pins, size, streets],
  );
  // A direct pan or pin drag fixes the current camera. A different search
  // or saved filter starts a new fit without changing the basemap setting.
  useLayoutEffect(() => {
    cancelAnimationFrame(raf.current);
    setCamera(undefined);
    setMenu(undefined);
    setPlacing(undefined);
    hover(undefined);
  }, [filterKey, field?.id]);
  const camera = manual ?? fit;
  const groups = useMemo(
    () => pinGroups(pins, camera, size),
    [pins, camera, size],
  );
  const preview =
    !busy &&
    !menu &&
    !drag &&
    !placing &&
    hovered &&
    groups.find((g) => g.items[0].row.id === hovered);
  const ready = size.width > 0 && size.height > 0;
  const pick =
    placing &&
    !placing.locked &&
    onEdit &&
    rows.some((row) => row.id === placing.id)
      ? placing
      : undefined;
  const stop = () => cancelAnimationFrame(raf.current);
  const cancel = () => {
    setPlacing(undefined);
    hover(undefined);
    setMenu(undefined);
    const active = gesture.current;
    gesture.current = undefined;
    setDrag(undefined);
    if (active && frame.current?.hasPointerCapture(active.id))
      frame.current.releasePointerCapture(active.id);
  };
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [field?.id]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => {
    const node = frame.current;
    if (!node || !ready) return;
    const wheel = (event: WheelEvent) => {
      if (
        !node.contains(event.target as Node) ||
        gesture.current ||
        !event.deltaY
      )
        return;
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !node.contains(document.activeElement)
      )
        return;
      if ((event.target as HTMLElement)?.closest(".map-tools,.map-credit"))
        return;
      event.preventDefault();
      stop();
      hover(undefined);
      setMenu(undefined);
      const point = localPoint(node, event);
      const unit =
        event.deltaMode === 1 ? 0.065 : event.ctrlKey ? 0.021 : 0.004;
      const by = clamp(-event.deltaY * unit, -1.3, 1.3);
      setCamera((current) => zoomAt(current ?? fit, size, by, point));
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [field?.id, ready, size, fit]);
  useEffect(() => {
    if (!placing && !drag) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [placing, drag]);

  if (!field)
    return (
      <div className="db-map map-no-field">
        <MapPin />
        <p>
          {zh
            ? "请添加地点属性以显示地图。"
            : "Add a place property to show the map."}
        </p>
        {onCreateField && (
          <button type="button" className="focus-ring" onClick={onCreateField}>
            <Plus />
            {zh ? "添加地点" : "Add place property"}
          </button>
        )}
      </div>
    );
  const fly = (to?: Camera) => {
    stop();
    cancel();
    const end = to ?? fit;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCamera(to);
      return;
    }
    const started = performance.now();
    const step = (time: number) => {
      const t = (time - started) / 225;
      if (t >= 1) {
        setCamera(to);
        return;
      }
      setCamera(tweenCamera(camera, end, t));
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  const change = (row: DBRow, place: GeoValue | null, keepCamera = false) => {
    if (!onEdit || busy || row.locked) return;
    const delta = {
      rowId: row.id,
      before: placeCell(row, field.id),
      after: place,
    };
    stop();
    if (keepCamera || pick) setCamera(camera);
    else if (place) setCamera(undefined);
    startEdit(async () => {
      stage({ ...delta, fieldId: field.id });
      await onEdit(field, [delta]);
    });
  };
  const actions: MapActions = {
    fieldId: field.id,
    locale,
    open: onOpen,
    comment: (row) => {
      const view = frame.current;
      if (!view) return;
      const origin =
        view.querySelector<HTMLElement>(
          '[data-map-row="' + CSS.escape(row.id) + '"]',
        ) ??
        view.querySelector<HTMLElement>(".map-index") ??
        view;
      openRecordDiscussion(origin, row.id);
    },
    change: onEdit && !busy ? change : undefined,
    pick: (row) => {
      cancel();
      setPlacing(row);
      requestAnimationFrame(() =>
        frame.current?.focus({ preventScroll: true }),
      );
    },
  };
  const begin = (event: ReactPointerEvent, pin?: PlacePin) => {
    const node = frame.current;
    if (
      !node ||
      gesture.current ||
      !event.isPrimary ||
      event.button !== 0 ||
      event.ctrlKey
    )
      return;
    if (!pin && (event.target as Element).closest("[data-map-control]")) return;
    if (
      !pin &&
      (menu || document.querySelector(".db-place-popup[data-state=open]"))
    )
      return;
    if (!node.contains(event.target as Node)) return;
    stop();
    setMenu(undefined);
    const start = localPoint(node, event);
    const origin = pin
      ? (groups.find((group) => group.items[0] === pin) ?? start)
      : start;
    gesture.current = {
      id: event.pointerId,
      start,
      origin,
      camera,
      pin,
      moved: false,
    };
    if (!pin) {
      node.focus({ preventScroll: true });
      node.setPointerCapture(event.pointerId);
    } else
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };
  const move = (event: ReactPointerEvent, done = false) => {
    const current = gesture.current;
    const node = frame.current;
    if (!node || !current || event.pointerId !== current.id) return;
    const point = localPoint(node, event);
    const dx = point.x - current.start.x,
      dy = point.y - current.start.y;
    if (!current.moved && Math.hypot(dx, dy) > 4) {
      current.moved = true;
      hover(undefined);
      // Capturing on the frame keeps the final click off a moved pin.
      node.setPointerCapture(current.id);
    }
    if (current.moved) {
      const x = current.origin.x + dx,
        y = current.origin.y + dy;
      const row = current.pin?.row;
      if (row) {
        if (done && x >= 0 && y >= 0 && x <= size.width && y <= size.height) {
          void change(
            row,
            geographic({ x, y }, current.camera, size, row, field.id),
            true,
          );
        }
      } else setCamera(moveMap(current.camera, { x: dx, y: dy }));
      if (!done) setDrag({ x, y, rowId: row?.id });
    } else if (done && pick && !current.pin) {
      void change(
        pick,
        geographic(point, current.camera, size, pick, field.id),
      );
      setPlacing(undefined);
    }
    if (done) {
      gesture.current = undefined;
      setDrag(undefined);
    }
  };
  const fitLabel = zh ? "显示全部地点" : "Fit all places";
  const streetLabel = zh ? "街道地图" : "Street map";
  return (
    <div
      ref={frame}
      className="db-map focus-ring"
      role="region"
      aria-label={zh ? "地图" : "Map"}
      data-moving={!!drag || undefined}
      data-picking={!!pick || undefined}
      aria-busy={busy}
      tabIndex={0}
      onPointerDown={(e) => begin(e)}
      onPointerMove={(e) => move(e)}
      onPointerUp={(e) => move(e, true)}
      onPointerCancel={cancel}
      onLostPointerCapture={(event) => {
        if (
          event.target === frame.current &&
          gesture.current?.id === event.pointerId
        )
          cancel();
      }}
      onDoubleClick={(event) => {
        if ((event.target as Element).closest("[data-map-control]") || pick)
          return;
        fly(
          zoomAt(
            camera,
            size,
            event.shiftKey ? -1 : 1,
            localPoint(event.currentTarget, event),
          ),
        );
      }}
      onKeyDown={(event) => {
        if (
          event.target !== event.currentTarget ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey
        )
          return;
        const key = event.key;
        if (key === "+" || key === "=") fly(zoomAt(camera, size, 1));
        else if (key === "-") fly(zoomAt(camera, size, -1));
        else if (key === "0") fly();
        else if (
          ["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(key)
        )
          fly(
            moveMap(camera, {
              x: key === "ArrowLeft" ? 80 : key === "ArrowRight" ? -80 : 0,
              y: key === "ArrowUp" ? 80 : key === "ArrowDown" ? -80 : 0,
            }),
          );
        else if (key === "Escape") cancel();
        else if (key === "Enter" && pick) {
          void change(
            pick,
            geographic(
              { x: size.width / 2, y: size.height / 2 },
              camera,
              size,
              pick,
              field.id,
            ),
          );
          setPlacing(undefined);
        } else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {ready && (
        <>
          <MapCanvas
            camera={camera}
            size={size}
            pins={groups}
            streets={streets}
            zh={zh}
          />
          {groups.map((group) => {
            const id = group.items[0].row.id;
            const pos = drag?.rowId === id ? drag : group;
            return (
              <PinButton
                key={id}
                group={group}
                active={menu === id}
                hover={hover}
                actions={actions}
                openActions={(value) => setMenu(value ? id : undefined)}
                x={pos.x}
                y={pos.y}
                down={begin}
              />
            );
          })}
          {preview && preview.items.length === 1 && (
            <div
              role="tooltip"
              className="map-pin-preview"
              data-above={preview.y > 174 || undefined}
              style={{
                left: clamp(preview.x, 104, size.width - 104),
                top: preview.y > 174 ? preview.y - 34 : preview.y + 10,
              }}
            >
              <PinCard pin={preview.items[0]} locale={locale} />
            </div>
          )}
        </>
      )}
      {pick ? (
        <>
          <div
            className="map-picking map-control"
            data-map-control
            role="status"
          >
            <MapPin />
            <span>
              {zh ? "点击地图放置" : "Drop a pin for"}{" "}
              {pick.title || (zh ? "无标题" : "Untitled")}
            </span>
            <button
              type="button"
              aria-label={zh ? "取消" : "Cancel"}
              className="focus-ring"
              onClick={cancel}
            >
              <X />
            </button>
          </div>
          <div className="map-reticle" aria-hidden>
            <Plus />
          </div>
        </>
      ) : (
        <div className="map-overlay" data-map-control>
          <MapIndex
            actions={actions}
            pins={pins}
            missing={missing}
            extra={extra}
          />
        </div>
      )}
      <div className="map-tools" data-map-control>
        <button
          type="button"
          aria-label={streetLabel}
          aria-pressed={streets}
          className="map-control focus-ring"
          title={
            streets
              ? zh
                ? "切回离线地图"
                : "Switch to offline map"
              : zh
                ? "加载街道地图，会向 OpenFreeMap 请求当前区域"
                : "Street map · Requests the visible area from OpenFreeMap"
          }
          onClick={() => {
            stop();
            setStreets((value) => !value);
          }}
        >
          <Layers />
        </button>
        <div className="map-control">
          <button
            type="button"
            aria-label={zh ? "放大" : "Zoom in"}
            className="focus-ring"
            onClick={() => fly(zoomAt(camera, size, 1))}
          >
            <Plus />
          </button>
          <button
            type="button"
            aria-label={zh ? "缩小" : "Zoom out"}
            className="focus-ring"
            onClick={() => fly(zoomAt(camera, size, -1))}
          >
            <Minus />
          </button>
        </div>
        <button
          type="button"
          title={fitLabel}
          aria-label={fitLabel}
          className="map-control focus-ring"
          onClick={() => fly()}
        >
          <Maximize />
        </button>
      </div>
    </div>
  );
}
