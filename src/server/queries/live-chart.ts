import { applyView, type QueryProperty } from "@/lib/database-query";
import { liveViewSelect, planLiveView } from "./live-chart-view";
import { prisma } from "@/lib/db";
import {
  bindLiveChart,
  canSplit,
  dataKey,
  liveFields,
  type LiveChart,
} from "@/lib/visuals/live-chart";
import type {
  DBProperty,
  DBRow,
  PropertyConfig,
} from "@/components/database/database-types";

export type LiveCursor = {
  position: number;
  id: string;
  viewRevision?: string;
};
export type LiveSnapshot = {
  title: string;
  properties: DBProperty[];
  binding: LiveChart | null;
  rows: DBRow[];
  next: LiveCursor | null;
};

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// Never return formula bodies, autofill prompts or unrelated data in a
// private database block. Neither the host document nor an iframe receives
// a copy of the retrieved rows.
function displayConfig(raw: unknown, type: string) {
  const input = object(raw);
  const config: PropertyConfig = {};
  if (input.primary === true && type === "TEXT") config.primary = true;
  if (
    ["STATUS", "SELECT", "MULTI_SELECT"].includes(type) &&
    Array.isArray(input.options)
  ) {
    config.options = input.options.flatMap((entry) => {
      const { id, name, color } = object(entry);
      return typeof id === "string" && typeof name === "string"
        ? [{ id, name, color: typeof color === "string" ? color : "gray" }]
        : [];
    });
  }
  if (
    type === "NUMBER" &&
    (input.format === "percent" || input.format === "currency")
  ) {
    config.format = input.format;
    if (typeof input.currency === "string" && /^[A-Z]{3}$/.test(input.currency))
      config.currency = input.currency;
  }
  return config;
}

function plotCell(raw: unknown, type?: string) {
  const cell = object(raw);
  switch (type) {
    case "NUMBER": {
      const n = typeof raw === "number" ? raw : cell.number;
      return typeof n === "number" && Number.isFinite(n) ? { number: n } : null;
    }
    case "DATE":
      return typeof cell.start === "string" ? { start: cell.start } : null;
    case "TEXT": {
      const value = typeof raw === "string" ? raw : cell.text;
      return typeof value === "string" ? { text: value } : null;
    }
    case "CHECKBOX":
      return { checked: raw === true || cell.checked === true };
    case "MULTI_SELECT":
      return Array.isArray(cell.optionIds)
        ? { optionIds: cell.optionIds.filter((v) => typeof v === "string") }
        : null;
    case "SELECT":
    case "STATUS":
      return typeof cell.optionId === "string"
        ? { optionId: cell.optionId }
        : null;
    default:
      return null;
  }
}

export function isLiveCursor(value: unknown): value is LiveCursor {
  const cursor = object(value);
  return (
    typeof cursor.position === "number" &&
    Number.isFinite(cursor.position) &&
    (cursor.viewRevision === undefined ||
      (typeof cursor.viewRevision === "string" &&
        cursor.viewRevision.length <= 170)) &&
    dataKey(cursor.id)
  );
}

/** The caller must authorize the database for this viewer before each batch.
 * Every table relation is scoped again, including the cells and the parent. */
export async function liveChartBatch(
  workspaceId: string,
  config: LiveChart,
  after: LiveCursor | null,
  readable: Set<string> | null,
): Promise<LiveSnapshot | null> {
  const { databaseId } = config;
  if (readable && !readable.has(databaseId)) return null;
  const database = await prisma.page.findFirst({
    where: { id: databaseId, workspaceId, type: "DATABASE", deletedAt: null },
    select: {
      title: true,
      views: config.viewId
        ? { where: { id: config.viewId }, select: liveViewSelect }
        : false,
      properties: {
        where: { type: { in: [...liveFields] } },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, type: true, name: true, config: true },
      },
    },
  });
  if (!database) return null;
  const properties = database.properties.map((field) => ({
    ...field,
    config: displayConfig(field.config, field.type),
  }));
  const view = config.viewId && database.views?.[0];
  const plan = view ? planLiveView(view, properties) : null;
  if (config.viewId && !plan) return null;
  // A saved filter may change between pages. Never combine two populations.
  if (after && after.viewRevision !== plan?.revision) return null;
  const binding = bindLiveChart(config, properties);
  const snapshot = { title: database.title, properties, binding };
  if (!binding) return { ...snapshot, rows: [], next: null };
  const ids = properties
    .filter(
      (field) =>
        !field.config.primary &&
        [
          binding.chart === "number" ? null : binding.axis,
          binding.value,
          canSplit(binding.chart) ? binding.split : null,
        ].includes(field.id),
    )
    .map((field) => field.id);
  const plotted = new Set(ids);
  const needed = plan ? [...new Set([...ids, ...plan.fields])] : ids;
  const types = new Map(properties.map((field) => [field.id, field.type]));
  const size = 1000;
  const page = await prisma.page.findMany({
    where: {
      workspaceId,
      parentId: databaseId,
      deletedAt: null,
      ...(readable ? { id: { in: [...readable] } } : {}),
      ...(plan?.formId ? { formResponse: { viewId: plan.formId } } : {}),
      ...(after
        ? {
            OR: [
              { position: { gt: after.position } },
              { position: after.position, id: { gt: after.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    take: size + 1,
    select: {
      id: true,
      title: true,
      position: true,
      propertyValues: {
        where: {
          property: { databasePageId: databaseId },
          propertyId: { in: needed },
        },
        select: { propertyId: true, value: true },
      },
    },
  });
  const last = page[size - 1];
  const next =
    page.length > size
      ? {
          position: last.position,
          id: last.id,
          ...(plan ? { viewRevision: plan.revision } : {}),
        }
      : null;
  // The cursor follows the raw batch, even if every row in it is filtered out.
  const batch = page.slice(0, size).map((row) => ({ ...row, icon: null }));
  const filtered = plan?.fields.size
    ? applyView(batch, properties as QueryProperty[], plan.config).rows
    : batch;
  const rows = filtered.map(({ id, title, propertyValues }) => ({
    id,
    title,
    icon: null,
    propertyValues: propertyValues
      .filter((cell) => plotted.has(cell.propertyId))
      .map(({ propertyId, value }) => ({
        propertyId,
        value: plotCell(value, types.get(propertyId)),
      })),
  }));
  return { ...snapshot, rows, next };
}
