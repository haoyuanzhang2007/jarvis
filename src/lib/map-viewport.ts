import type { GeoValue } from "./geo";

export type Point = { x: number; y: number };
export type MapSize = { width: number; height: number };
export type Camera = Point & { zoom: number };
export type Tile = Point & { z: number; index: number; key: string };
export const TILE_SIZE = 512;
export const MAX_ZOOM = 18;
const MAX_LAT = 85.0511287798066;
export const clamp = (a: number, min: number, max: number) =>
  Math.max(min, Math.min(max, a));
export const wrap = (a: number) => a - Math.floor(a);
export const worldSize = (camera: Camera) => TILE_SIZE * 2 ** camera.zoom;
const dx = (a: number) => wrap(a + 0.5) - 0.5;

export function project({ lat, lng }: GeoValue): Point {
  const phi = (clamp(lat, -MAX_LAT, MAX_LAT) * Math.PI) / 180;
  return {
    x: (lng + 180) / 360,
    y: (1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2,
  };
}

export function unproject(p: Point): GeoValue {
  return {
    lng: wrap(p.x) * 360 - 180,
    lat:
      (Math.atan(Math.sinh((1 - 2 * clamp(p.y, 0, 1)) * Math.PI)) * 180) /
      Math.PI,
  };
}

export function toScreen(point: Point, camera: Camera, size: MapSize): Point {
  const space = worldSize(camera);
  return {
    x: size.width / 2 + dx(point.x - camera.x) * space,
    y: size.height / 2 + (point.y - camera.y) * space,
  };
}

export function fromScreen(point: Point, camera: Camera, size: MapSize): Point {
  const space = worldSize(camera);
  return {
    x: wrap(camera.x + (point.x - size.width / 2) / space),
    y: clamp(camera.y + (point.y - size.height / 2) / space, 0, 1),
  };
}

export function moveMap(camera: Camera, delta: Point): Camera {
  const space = worldSize(camera);
  return {
    zoom: camera.zoom,
    x: wrap(camera.x - delta.x / space),
    y: clamp(camera.y - delta.y / space, 0, 1),
  };
}

export function zoomAt(
  camera: Camera,
  size: MapSize,
  delta: number,
  focus?: Point,
): Camera {
  const next = { ...camera, zoom: clamp(camera.zoom + delta, -0.5, MAX_ZOOM) };
  if (!focus) return next;
  const ratio = 1 - worldSize(next) / worldSize(camera);
  return moveMap(next, {
    x: (focus.x - size.width / 2) * ratio,
    y: (focus.y - size.height / 2) * ratio,
  });
}

/** Fit the shortest longitudinal arc, even for a trip crossing 180°. */
export function fitPlaces(
  places: readonly GeoValue[],
  size: MapSize,
  max = 11,
): Camera {
  if (!places.length)
    return {
      x: 0.53,
      y: 0.425,
      zoom: clamp(Math.log2(Math.max(256, size.width) / TILE_SIZE), -0.5, 3),
    };
  const points = places.map(project);
  const xs = points.map((p) => wrap(p.x)).sort((a, b) => a - b);
  const ys = points.map((p) => p.y);
  let left = xs[0],
    gap = xs[0] + 1 - xs[xs.length - 1];
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] - xs[i - 1] > gap) {
      gap = xs[i] - xs[i - 1];
      left = xs[i];
    }
  }
  const right = left + 1 - gap;
  const top = Math.min(...ys),
    bottom = Math.max(...ys);
  const w = Math.max(64, size.width - 144),
    h = Math.max(64, size.height - 136);
  const zoom = Math.min(
    Math.log2(w / Math.max(right - left, 1e-9) / TILE_SIZE),
    Math.log2(h / Math.max(bottom - top, 1e-9) / TILE_SIZE),
  );
  return {
    x: wrap((left + right) / 2),
    y: (top + bottom) / 2,
    zoom: clamp(zoom, -0.5, max),
  };
}

export function tweenCamera(start: Camera, end: Camera, t: number) {
  const factor = 1 - (1 - clamp(t, 0, 1)) ** 3;
  return {
    x: wrap(start.x + dx(end.x - start.x) * factor),
    y: start.y + (end.y - start.y) * factor,
    zoom: start.zoom + (end.zoom - start.zoom) * factor,
  };
}

/** Only currently visible vector tiles. index is unwrapped for on-canvas placement. */
export function screenTiles(camera: Camera, size: MapSize): Tile[] {
  const z = clamp(Math.floor(camera.zoom), 0, 14);
  const n = 2 ** z;
  const scale = n / worldSize(camera);
  const tiles: Tile[] = [];
  const min = Math.floor(camera.x * n - (size.width * scale) / 2);
  const max = Math.ceil(camera.x * n + (size.width * scale) / 2);
  const top = Math.max(0, Math.floor(camera.y * n - (size.height * scale) / 2));
  const bottom = Math.min(
    n,
    Math.ceil(camera.y * n + (size.height * scale) / 2),
  );
  for (let i = min; i < max; i++) {
    const x = ((i % n) + n) % n;
    for (let y = top; y < bottom; y++) {
      tiles.push({ x, y, z, index: i, key: [z, x, y].join("/") });
    }
  }
  return tiles;
}

/** Stable order, no coordinate jitter. Collocated pages remain selectable as a list. */
export function pinGroups<T extends { place: GeoValue }>(
  pins: readonly T[],
  camera: Camera,
  size: MapSize,
) {
  const groups: (Point & { items: T[] })[] = [];
  for (const pin of pins) {
    const { x, y } = toScreen(project(pin.place), camera, size);
    if (x < -24 || x > size.width + 24 || y < -12 || y > size.height + 36)
      continue;
    const hit = groups.find(
      (g) => Math.abs(x - g.x) < 24 && Math.abs(y - g.y) < 26,
    );
    if (hit) hit.items.push(pin);
    else groups.push({ x, y, items: [pin] });
  }
  return groups;
}
