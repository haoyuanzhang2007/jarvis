import type { City } from "@/lib/map-places";
import {
  project,
  toScreen,
  worldSize,
  type Camera,
  type MapSize,
  type Point,
  type Tile,
} from "@/lib/map-viewport";
import { VectorTile, type VectorTileFeature } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";

type Shape = { path: Path2D; x1: number; x2: number; y1: number; y2: number };
type Earth = { land: Shape[]; lakes: Shape[]; borders: Shape[]; size: number };
type Layer =
  | "parks"
  | "building"
  | "station"
  | "water"
  | "river"
  | "border"
  | "rail"
  | "minor"
  | "road"
  | "main"
  | "highway";
type Caption = Point & {
  name: string;
  translated: string;
  size: number;
  priority: number;
  angle: number;
  span?: number;
  water?: boolean;
};
export type StreetTile = {
  layers: Partial<Record<Layer, Path2D>>;
  labels: Caption[];
};
type Context = CanvasRenderingContext2D;

let earth: Promise<Earth> | undefined;
function trace(parts: number[][][]): Shape[] {
  return parts.map((rings) => {
    let x1 = Infinity,
      y1 = Infinity,
      x2 = -Infinity,
      y2 = -Infinity;
    const path = new Path2D();
    for (const coords of rings) {
      let x = 0,
        y = 0;
      for (let i = 0; i < coords.length; i += 2) {
        x += coords[i];
        y += coords[i + 1];
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
        x1 = Math.min(x1, x);
        x2 = Math.max(x2, x);
        y1 = Math.min(y1, y);
        y2 = Math.max(y2, y);
      }
    }
    return { path, x1, x2, y1, y2 };
  });
}

export function loadEarth(): Promise<Earth> {
  return (earth ??= fetch("/maps/earth.json", { credentials: "omit" })
    .then(async (res) => {
      if (!res.ok) throw new Error("No offline basemap");
      const file = await res.json();
      return {
        size: file.size,
        land: trace(file.land),
        lakes: trace(file.lakes),
        borders: trace(file.borders),
      };
    })
    .catch((error) => {
      earth = undefined;
      throw error;
    }));
}

function layerName(
  layer: string,
  f: VectorTileFeature,
  z: number,
): Layer | null {
  const name = f.properties.class;
  switch (layer) {
    case "water":
      return "water";
    case "waterway":
      return "river";
    case "boundary":
      return Number(f.properties.admin_level) <= 6 ? "border" : null;
    case "landcover":
    case "landuse":
    case "park":
      if (
        layer === "park" ||
        [
          "park",
          "grass",
          "wood",
          "forest",
          "meadow",
          "recreation_ground",
          "cemetery",
          "garden",
          "pitch",
          "grassland",
        ].includes(String(name))
      )
        return "parks";
      if (
        [
          "hospital",
          "school",
          "university",
          "railway",
          "industrial",
          "stadium",
          "airport",
        ].includes(String(name))
      )
        return "station";
      return null;
    case "building":
      return z >= 14 ? "building" : null;
    case "transportation":
      if (f.type !== 2 || name === "ferry") return null;
      if (name === "rail" || name === "transit") return z >= 11 ? "rail" : null;
      if (name === "motorway" || name === "trunk") return "highway";
      if (["primary", "secondary", "tertiary"].includes(String(name)))
        return "main";
      if (
        ["minor", "residential", "unclassified", "raceway"].includes(
          String(name),
        )
      )
        return z >= 10 ? "road" : null;
      return z >= 13 ? "minor" : null;
    default:
      return null;
  }
}

function caption(
  layer: string,
  feature: VectorTileFeature,
  z: number,
): Caption | undefined {
  const f = feature.properties;
  const name = String(
    f["name:en"] || f.name_en || f["name:latin"] || f.name_int || f.name || "",
  )
    .trim()
    .slice(0, 64);
  const translated = String(
    f["name:zh-Hans"] || f["name:zh"] || f.name_zh || f.name || name,
  )
    .trim()
    .slice(0, 64);
  if (!name || (layer === "transportation_name" && z < 11)) return;
  const points = feature.loadGeometry()[0];
  if (!points?.length) return;
  const scale = 1 / feature.extent;
  if (layer === "transportation_name") {
    let half = 0;
    const lengths = [0];
    for (let i = 1; i < points.length; i++) {
      half += Math.hypot(
        points[i].x - points[i - 1].x,
        points[i].y - points[i - 1].y,
      );
      lengths.push(half);
    }
    const span = half * scale;
    if (span < 0.035) return;
    half /= 2;
    const i = lengths.findIndex((l) => l >= half);
    if (i < 1) return;
    const a = points[i - 1],
      b = points[i],
      t = (half - lengths[i - 1]) / (lengths[i] - lengths[i - 1]);
    let angle = Math.atan2(b.y - a.y, b.x - a.x);
    if (angle > Math.PI / 2) angle -= Math.PI;
    if (angle < -Math.PI / 2) angle += Math.PI;
    return {
      name,
      translated,
      angle,
      span,
      x: (a.x + t * (b.x - a.x)) * scale,
      y: (a.y + t * (b.y - a.y)) * scale,
      size: 10.5,
      priority: ["primary", "secondary", "tertiary"].includes(String(f.class))
        ? 15
        : 24,
    };
  }
  if (
    layer === "place" &&
    ![
      "city",
      "state",
      "country",
      "town",
      "suburb",
      "quarter",
      "neighbourhood",
      "village",
    ].includes(String(f.class))
  )
    return;
  const p = points[Math.floor(points.length / 2)];
  const major =
    f.class === "city" || f.class === "state" || f.class === "country";
  return {
    name,
    translated,
    x: p.x * scale,
    y: p.y * scale,
    angle: 0,
    size: major ? 14 : 12,
    priority: layer === "water_name" ? 13 : Math.min(12, Number(f.rank) || 8),
    water: layer === "water_name",
  };
}

/** Vector data is inert. Decode a tile once into grouped paths, then redraw
 * those paths at the live fractional zoom during a pan or trackpad gesture. */
export function decodeStreets(bytes: Uint8Array, z: number): StreetTile {
  const tile = new VectorTile(new PbfReader(bytes));
  const paths: StreetTile = { layers: {}, labels: [] };
  const accepted = [
    "landuse",
    "landcover",
    "park",
    "building",
    "water",
    "waterway",
    "boundary",
    "transportation",
    "place",
    "water_name",
    "transportation_name",
  ];
  let cost = 0;
  for (const id of accepted) {
    const layer = tile.layers[id];
    if (!layer) continue;
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      if (!feature.extent || ++cost > 600_000)
        throw new Error("Map tile too dense");
      if (id === "place" || id.endsWith("_name")) {
        const text = caption(id, feature, z);
        if (text && paths.labels.length < 2500) paths.labels.push(text);
        continue;
      }
      const key = layerName(id, feature, z);
      if (!key) continue;
      const path = (paths.layers[key] ??= new Path2D());
      const k = 4096 / feature.extent;
      for (const ring of feature.loadGeometry()) {
        if (!ring.length) continue;
        cost += ring.length;
        if (cost > 600_000) throw new Error("Map tile too dense");
        path.moveTo(ring[0].x * k, ring[0].y * k);
        for (let j = 1; j < ring.length; j++)
          path.lineTo(ring[j].x * k, ring[j].y * k);
        if (feature.type === 3) path.closePath();
      }
    }
  }
  return paths;
}

const palettes = {
  day: {
    water: "#cfe9f8",
    bank: "#aecfde",
    land: "#fafaf8",
    border: "#cdcfc8",
    grass: "#dfefd1",
    building: "#f2f0eb",
    station: "#f4f2ed",
    minor: "#e9e8e4",
    road: "#e0e0dc",
    main: "#dadbd5",
    highway: "#cecec8",
    rail: "#ceccca",
    text: "#505762",
    label: "#666a70",
    blue: "#5382a1",
    halo: "#ffffffce",
  },
  night: {
    water: "#202f3d",
    bank: "#32414e",
    land: "#2e3032",
    border: "#45484e",
    grass: "#303e34",
    building: "#35383c",
    station: "#333436",
    minor: "#3b3e40",
    road: "#494c50",
    main: "#51565c",
    highway: "#63676c",
    rail: "#484b50",
    text: "#d1d6dc",
    label: "#b5bac2",
    blue: "#8fb5d0",
    halo: "#292a2cdb",
  },
};
type Palette = typeof palettes.day;

function drawEarth(
  ctx: Context,
  earth: Earth,
  p: Palette,
  camera: Camera,
  size: MapSize,
) {
  const space = worldSize(camera);
  const scale = space / earth.size;
  const left = size.width / 2 - camera.x * space,
    top = size.height / 2 - camera.y * space;
  const path = (items: Shape[], tx: number, fill?: string, stroke?: string) => {
    if (fill) ctx.fillStyle = fill;
    if (stroke) ctx.strokeStyle = stroke;
    for (const item of items) {
      if (
        tx + item.x2 * scale < -1 ||
        tx + item.x1 * scale > size.width + 1 ||
        top + item.y2 * scale < -1 ||
        top + item.y1 * scale > size.height + 1 ||
        Math.max(item.y2 - item.y1, item.x2 - item.x1) * scale < 0.65
      )
        continue;
      if (fill) ctx.fill(item.path, "evenodd");
      if (stroke) ctx.stroke(item.path);
    }
  };
  for (
    let i = Math.floor(-left / space);
    i < Math.ceil((size.width - left) / space);
    i++
  ) {
    const tx = left + i * space;
    ctx.save();
    ctx.translate(tx, top);
    ctx.scale(scale, scale);
    ctx.lineWidth = 0.8 / scale;
    path(earth.land, tx, p.land, p.bank);
    path(earth.lakes, tx, p.water);
    ctx.setLineDash([3 / scale, 2 / scale]);
    path(earth.borders, tx, undefined, p.border);
    ctx.restore();
  }
}

function drawTile(
  ctx: Context,
  data: StreetTile,
  p: Palette,
  x: number,
  y: number,
  width: number,
  zoom: number,
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x - 0.35, y - 0.35, width + 0.7, width + 0.7);
  ctx.clip();
  ctx.fillStyle = p.land;
  ctx.fillRect(x - 0.5, y - 0.5, width + 1, width + 1);
  const scale = width / 4096;
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const paint = (key: Layer, color: string, weight?: number) => {
    const shape = data.layers[key];
    if (!shape) return;
    if (weight) {
      ctx.strokeStyle = color;
      ctx.lineWidth = weight / scale;
      ctx.stroke(shape);
    } else {
      ctx.fillStyle = color;
      ctx.fill(shape);
    }
  };
  paint("station", p.station);
  paint("parks", p.grass);
  paint("building", p.building);
  paint("water", p.water);
  paint("river", p.water, zoom > 13 ? 2 : 1);
  const k = Math.max(0.42, Math.min(4.6, 2 ** ((zoom - 13) * 0.62)));
  paint("minor", p.minor, Math.max(0.7, 1.05 * k));
  paint("road", p.road, Math.max(1, 2.05 * k));
  paint("main", p.main, Math.max(1.2, 3.8 * k));
  paint("highway", p.highway, Math.max(1.8, 4.5 * k));
  ctx.setLineDash([3 / scale, 1.6 / scale]);
  paint("rail", p.rail, 0.8 * k);
  paint("border", p.border, 0.8);
  ctx.restore();
}

type Box = { x: number; y: number; w: number; h: number };
function paintCaptions(
  ctx: Context,
  captions: Caption[],
  pins: Point[],
  p: Palette,
  size: MapSize,
  zh: boolean,
) {
  const occupied: Box[] = pins.map((pin) => ({
    x: pin.x,
    y: pin.y - 10,
    w: 14,
    h: 15,
  }));
  const names = new Set<string>();
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const item of captions.sort((a, b) => a.priority - b.priority)) {
    const { x, y, angle, span, priority } = item;
    const name = zh ? item.translated || item.name : item.name;
    if (names.has(name) || x < 0 || y < 0 || x > size.width || y > size.height)
      continue;
    const heavy = priority < 12;
    ctx.font =
      (heavy ? "560 " : "400 ") +
      item.size +
      "px -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif";
    const textWidth = ctx.measureText(name).width;
    if (span && span < textWidth + 16) continue;
    const w = (Math.abs(Math.cos(angle)) * textWidth) / 2 + 6;
    const h = (Math.abs(Math.sin(angle)) * textWidth) / 2 + item.size / 2 + 4;
    if (
      x < w ||
      x > size.width - w ||
      y < h ||
      y > size.height - h ||
      occupied.some(
        (a) => Math.abs(a.x - x) < w + a.w && Math.abs(a.y - y) < h + a.h,
      )
    )
      continue;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.strokeStyle = p.halo;
    ctx.lineWidth = 3.3;
    ctx.strokeText(name, 0, 0);
    ctx.fillStyle = item.water ? p.blue : heavy ? p.text : p.label;
    ctx.fillText(name, 0, 0);
    ctx.restore();
    names.add(name);
    occupied.push({ x, y, w, h });
    if (occupied.length > 350) break;
  }
  ctx.restore();
}

export function paintMap(
  canvas: HTMLCanvasElement,
  camera: Camera,
  size: MapSize,
  pins: Point[],
  earth: Earth | undefined,
  cities: City[],
  tiles: Tile[],
  cache: Map<string, StreetTile>,
  dark: boolean,
  zh: boolean,
) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx || !size.width || !size.height) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(size.width * dpr),
    h = Math.round(size.height * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const p = dark ? palettes.night : palettes.day;
  ctx.fillStyle = p.water;
  ctx.fillRect(0, 0, size.width, size.height);
  const labels: Caption[] = [];
  const complete =
    tiles.length > 0 && tiles.every((tile) => cache.has(tile.key));
  if (!complete) {
    if (earth) drawEarth(ctx, earth, p, camera, size);
    for (const city of cities) {
      if (camera.zoom + 1.2 < city[6]) continue;
      const { x, y } = toScreen(
        project({ lat: city[4], lng: city[5] }),
        camera,
        size,
      );
      if (x < 0 || x > size.width || y < 0 || y > size.height) continue;
      labels.push({
        x,
        y,
        name: city[0],
        translated: city[1],
        angle: 0,
        size: city[6] < 3 ? 13 : 11.5,
        priority: city[6],
      });
    }
  }
  const space = worldSize(camera);
  for (const tile of tiles) {
    const data = cache.get(tile.key);
    if (!data) continue;
    const width = space / 2 ** tile.z;
    const x = tile.index * width - camera.x * space + size.width / 2;
    const y = tile.y * width - camera.y * space + size.height / 2;
    drawTile(ctx, data, p, x, y, width, camera.zoom);
    for (const label of data.labels)
      labels.push({
        ...label,
        x: x + label.x * width,
        y: y + label.y * width,
        span: label.span && label.span * width,
      });
  }
  paintCaptions(ctx, labels, pins, p, size, zh);
}
