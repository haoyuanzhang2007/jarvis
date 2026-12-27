import type { ViewType } from "./view-config-schema";

/** Layouts over an ordinary table. Older databases and exported tables
 * retain a valid fallback without duplicating a single record. */
export type CanvasKind = "DASHBOARD" | "CUSTOM" | "FEED";
export type DesktopViewType = ViewType | CanvasKind;

export const widgetKinds = [
  "COUNT",
  "CHART",
  "TABLE",
  "LIST",
  "BOARD",
  "GALLERY",
  "CALENDAR",
  "TIMELINE",
] as const;
export type WidgetKind = (typeof widgetKinds)[number];
export function widgetFieldSupported(kind: WidgetKind, type: string) {
  switch (kind) {
    case "COUNT":
      return type === "NUMBER";
    case "CALENDAR":
    case "TIMELINE":
      return type === "DATE";
    case "CHART":
    case "BOARD":
      return [
        "STATUS",
        "SELECT",
        "MULTI_SELECT",
        "CHECKBOX",
        "TEXT",
        "DATE",
        "NUMBER",
      ].includes(type);
    default:
      return false;
  }
}
export type Widget = {
  id: string;
  kind: WidgetKind;
  width: number;
  viewId?: string;
  title?: string;
  propertyId?: string;
  search?: string;
};
export type WidgetRow = { height: number; items: Widget[] };
export type Dashboard = { kind: "DASHBOARD"; rows: WidgetRow[] };
export type CustomView = { kind: "CUSTOM"; html: string; fields: string[] };
export type FeedView = {
  kind: "FEED";
  byline: boolean;
  icon: boolean;
  wrap: boolean;
  limit: 10 | 25 | 50 | 100;
};
export type ViewCanvas = Dashboard | CustomView | FeedView;
export const maxWidgets = 12;
export const maxAcross = 4;
export const maxCustomSource = 64000;

export function isCanvas(value: unknown): value is CanvasKind {
  return value === "DASHBOARD" || value === "CUSTOM" || value === "FEED";
}
export function isWidgetKind(value: unknown): value is WidgetKind {
  return widgetKinds.some((kind) => value === kind);
}
export function newCanvas(kind: CanvasKind): ViewCanvas {
  if (kind === "FEED") return { kind, byline: true, icon: true, wrap: false, limit: 10 };
  if (kind === "CUSTOM") return { kind, html: "", fields: [] };
  return {
    kind,
    rows: [
      {
        height: 232,
        items: [
          { id: "summary", kind: "COUNT", width: 34 },
          { id: "distribution", kind: "CHART", width: 66 },
        ],
      },
      { height: 316, items: [{ id: "records", kind: "TABLE", width: 100 }] },
    ],
  };
}
function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
function id(value: unknown) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
    ? value
    : undefined;
}
function bounded(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.round(value)))
    : fallback;
}
function limited(value: unknown, limit: number) {
  return typeof value === "string"
    ? value.slice(0, limit).replace(/\0/g, "")
    : "";
}

/** Validate before both storage and rendering. Reject malformed layouts
 * atomically so a corrupted row cannot silently drop adjacent widgets. */
export function readCanvas(value: unknown): ViewCanvas | undefined {
  const config = object(value);
  if (!config || !isCanvas(config.kind)) return;
  if (config.kind === "FEED") {
    return {
      kind: "FEED", byline: config.byline !== false, icon: config.icon !== false, wrap: config.wrap === true,
      limit: config.limit === 25 || config.limit === 50 || config.limit === 100 ? config.limit : 10,
    };
  }
  if (config.kind === "CUSTOM") {
    if (
      typeof config.html !== "string" ||
      config.html.length > maxCustomSource ||
      config.html.includes("\0") ||
      !Array.isArray(config.fields) ||
      config.fields.length > 24 ||
      !config.fields.every(id)
    )
      return;
    return {
      kind: "CUSTOM",
      html: config.html,
      fields: Array.from(new Set<string>(config.fields as string[])),
    };
  }
  if (!Array.isArray(config.rows) || config.rows.length > maxWidgets) return;
  const seen = new Set<string>();
  const rows: WidgetRow[] = [];
  for (const input of config.rows) {
    const row = object(input);
    if (
      !row ||
      !Array.isArray(row.items) ||
      !row.items.length ||
      row.items.length > maxAcross
    )
      return;
    const items: Widget[] = [];
    for (const item of row.items) {
      const entry = object(item);
      const key = id(entry?.id);
      if (
        !entry ||
        !key ||
        seen.has(key) ||
        seen.size >= maxWidgets ||
        !isWidgetKind(entry.kind)
      )
        return;
      seen.add(key);
      const result: Widget = {
        id: key,
        kind: entry.kind,
        width: bounded(entry.width, 100, 1, 10000),
      };
      const title = limited(entry.title, 100);
      const search = limited(entry.search, 200);
      const source = id(entry.viewId);
      const field = id(entry.propertyId);
      if (title) result.title = title;
      if (search) result.search = search;
      if (entry.viewId !== undefined && !source) return;
      if (entry.propertyId !== undefined && !field) return;
      if (source) result.viewId = source;
      if (field) result.propertyId = field;
      items.push(result);
    }
    rows.push({ height: bounded(row.height, 280, 148, 840), items });
  }
  return { kind: "DASHBOARD", rows };
}

export function layoutOf(view: { type: string; config: unknown }) {
  const kind = object(object(view.config)?.canvas)?.kind;
  return view.type === "TABLE" && isCanvas(kind) ? kind : view.type;
}

export function widgetCount(rows: WidgetRow[]) {
  return rows.reduce((sum, row) => sum + row.items.length, 0);
}

/** Drop slots are numbered before removal. An insertion at a row boundary
 * can promote a widget to a new full-width row. */
export type Slot = { row: number; column?: number };
export function placeWidget(
  rows: WidgetRow[],
  source: string | Widget,
  destination: Slot,
) {
  const { row, column } = destination;
  if (!Number.isInteger(row) || row < 0 || row > rows.length) return rows;
  const parent =
    typeof source === "string"
      ? rows.find((r) => r.items.some((w) => w.id === source))
      : undefined;
  const item =
    typeof source === "string"
      ? parent?.items.find((w) => w.id === source)
      : source;
  if (!item) return rows;
  if (
    !parent &&
    (widgetCount(rows) >= maxWidgets ||
      rows.some((r) => r.items.some((w) => w.id === item.id)))
  )
    return rows;
  const next = rows.map((r) => ({ ...r, items: [...r.items] }));
  if (column === undefined) {
    next.splice(row, 0, {
      height: parent?.height ?? (item.kind === "COUNT" ? 164 : 282),
      items: [{ ...item, width: 100 }],
    });
  } else {
    const target = next[row];
    if (
      !target ||
      !Number.isInteger(column) ||
      column < 0 ||
      column > target.items.length ||
      (rows[row] !== parent && target.items.length >= maxAcross)
    )
      return rows;
    const average =
      target.items.reduce((s, w) => s + w.width, 0) / target.items.length;
    target.items.splice(column, 0, {
      ...item,
      width: rows[row] === parent ? item.width : Math.round(average),
    });
  }
  if (parent) for (const r of next) r.items = r.items.filter((w) => w !== item);
  return next.filter((r) => r.items.length);
}

export function resizeRow(
  row: WidgetRow,
  divider: number,
  fraction: number,
): WidgetRow {
  if (
    !Number.isFinite(fraction) ||
    !Number.isInteger(divider) ||
    divider < 0 ||
    divider + 1 >= row.items.length
  )
    return row;
  const sum = row.items.reduce((s, w) => s + w.width, 0);
  const items = row.items.map((w) => ({
    ...w,
    width: Math.max(1, Math.round((w.width / sum) * 1000)),
  }));
  const left = items[divider],
    right = items[divider + 1];
  const pair = left.width + right.width;
  if (pair < 2) return row;
  const min = Math.min(120, Math.floor(pair / 2));
  left.width = bounded(
    left.width + fraction * 1000,
    left.width,
    min,
    pair - min,
  );
  right.width = pair - left.width;
  return { ...row, items };
}
