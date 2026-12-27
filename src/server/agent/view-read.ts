import { mapField, mapPins, MAX_PINS } from "@/lib/map-view";
import { layoutOf } from "@/lib/dashboard";
import { prisma } from "@/lib/db";
import {
  normalizeViewConfig,
  applyView,
  type QueryProperty,
} from "@/lib/database-query";
import { chartKind } from "@/lib/chart-options";
import { resultWindow } from "./result-window";
import { buildPlot, chartDimensions } from "@/lib/chart-data";
import { inViewOrder } from "@/lib/view-order";
import type { AggregationFn } from "@/lib/aggregations";
import { rememberCells } from "./cell-versions";
import { asObject, check, str, type AgentRun, type Args } from "./common";

const ids = (value: unknown) =>
  Array.isArray(value)
    ? [
        ...new Set(
          value
            .slice(0, 1000)
            .filter(
              (v): v is string => typeof v === "string" && v.length <= 64,
            ),
        ),
      ]
    : [];

/** Treat every client id as a hint. Never let a stale tab or a different
 * database supply a selected row, open page or model-facing title. */
export async function scopeView(run: AgentRun, active: string, raw: unknown) {
  const data = asObject(raw);
  if (data.databaseId !== active || !str(data.viewId)) return;
  const where = { workspaceId: run.workspaceId, deletedAt: null };
  const view = await prisma.databaseView.findFirst({
    where: {
      id: str(data.viewId),
      databasePageId: active,
      databasePage: { ...where, type: "DATABASE" },
    },
    select: { id: true, name: true, type: true, config:true, updatedAt: true },
  });
  if (!view) return;
  const rowIds = ids(data.rowIds);
  const peekId = str(data.peekId);
  const checked = await prisma.page.findMany({
    where: {
      ...where,
      parentId: active,
      id: { in: peekId ? [...rowIds, peekId] : rowIds },
    },
    select: { id: true, title: true, locked: true, updatedAt: true },
  });
  const allowed = new Set(checked.map((r) => r.id));
  const visible = rowIds.filter((id) => allowed.has(id));
  const selectedIds = new Set(ids(data.selected));
  const selected = visible.filter((id) => selectedIds.has(id));
  const focused = checked.find((r) => r.id === peekId);
  const locale = str(data.locale);
  run.view = {
    databaseId: active,
    viewId: view.id,
    type: layoutOf(view),
    name: view.name,
    peekId: focused?.id ?? null,
    selected,
    rowIds: visible,
    partial: data.partial === true || visible.length !== rowIds.length,
    weekStart: data.weekStart === 1 ? 1 : 0,
    locale: /^(en|zh|fr|es|de|ar)(-[a-zA-Z]{2,4})?$/.test(locale)
      ? locale
      : "en",
  };
  run.seen.set("databaseView/" + view.id, view.updatedAt.toISOString());
  if (focused) run.seen.set(focused.id, focused.updatedAt.toISOString());
  return {
    databaseId: active,
    viewId: view.id,
    name: view.name,
    type: layoutOf(view),
    ...(focused
      ? {
          openRow: {
            id: focused.id,
            title: focused.title,
            locked: focused.locked,
          },
        }
      : {}),
    selectedCount: selected.length,
    ...(selectedIds.size > selected.length
      ? { selectionIncomplete: true }
      : {}),
    ...(view.type !== "FORM"
      ? { displayedCount: visible.length, partial: run.view.partial }
      : {}),
  };
}

export async function readView(run: AgentRun, args: Args) {
  const viewId = str(args.viewId) || run.view?.viewId;
  check(viewId, "Use a view id from get_database_schema.");
  const view = await prisma.databaseView.findFirst({
    where: {
      id: viewId,
      databasePage: {
        workspaceId: run.workspaceId,
        type: "DATABASE",
        deletedAt: null,
      },
    },
  });
  check(view, "View not found.");
  const active = run.view?.viewId === view.id ? run.view : undefined;
  const databaseId = view.databasePageId;
  check(
    !run.limit || run.limit.databases.has(databaseId),
    "Choose a view from a database in context.",
  );
  const config = normalizeViewConfig(view.config);
  const scope = str(
    args.scope,
    active && view.type !== "FORM" ? "displayed" : "all",
  );
  if (scope !== "all")
    check(
      active && view.type !== "FORM",
      "This scope needs an open database view. For forms, use all.",
    );
  const included =
    scope === "selected"
      ? active?.selected
      : scope === "displayed"
        ? active?.rowIds
        : undefined;
  if (scope === "selected")
    check(included?.length, "There are no selected records in this view.");
  const properties = await prisma.property.findMany({
    where: { databasePageId: databaseId },
    orderBy: [{ position: "asc" }, { id: "asc" }],
  });
  const fields = properties as QueryProperty[];
  const offset = Number(args.offset ?? 0);
  const size = Number(args.pageSize ?? 20);
  const order =
    included ||
    (!config.sorts?.length &&
      (view.type === "GALLERY" ? config.gallery?.order : config.itemOrder)) ||
    undefined;
  const where = {
    parentId: databaseId,
    workspaceId: run.workspaceId,
    deletedAt: null,
    ...(included ? { id: { in: included } } : {}),
    ...(view.type === "FORM" ? { formResponse: { viewId: view.id } } : {}),
  };
  const rowsWanted =
    args.includeRows === true || !["MAP", "CHART"].includes(view.type);
  const direct =
    rowsWanted &&
    !order?.length &&
    (view.type === "FORM" ||
      !(
        config.filterBuilder ||
        config.filterTree?.length ||
        config.filters?.length ||
        config.breakdown ||
        config.sorts?.length
      ));
  // For the common unfiltered table this is a single page. When a saved
  // sort/filter needs the whole relation, read only the relevant columns
  // before selecting the final page, never thousands of unrelated long cells.
  const required = new Set<string>();
  function collectFilters(value: unknown) {
    if (Array.isArray(value)) {
      value.forEach(collectFilters);
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = asObject(value);
    if (typeof node.propertyId === "string") required.add(node.propertyId);
    for (const key of ["and", "or", "children"])
      if (Array.isArray(node[key])) collectFilters(node[key]);
  }
  collectFilters([
    config.filterBuilder,
    config.filters,
    config.filterTree,
    config.sorts,
  ]);
  for (const test of config.breakdown?.tests ?? []) required.add(test.field);
  if (!rowsWanted && view.type === "MAP") {
    const place = mapField(properties, config.placePropertyId);
    if (place) required.add(place.id);
  }
  if (!rowsWanted && view.type === "CHART") {
    const { axis, value, split } = chartDimensions(
      fields,
      chartKind(config.chartType),
      config.chart ?? {},
      config.groupByPropertyId,
    );
    for (const field of [axis, value, split]) if (field) required.add(field.id);
  }
  const projection = (all: boolean) => ({
    where: {
      property: { databasePageId: databaseId },
      ...(all ? {} : { propertyId: { in: [...required] } }),
    },
    orderBy: { propertyId: "asc" as const },
    select: { propertyId: true, value: true },
  });
  const [loaded, fullCount] = await Promise.all([
    prisma.page.findMany({
      where,
      orderBy:
        view.type === "FORM"
          ? [{ createdAt: "desc" }, { id: "asc" }]
          : [{ position: "asc" }, { id: "asc" }],
      ...(direct ? { take: size, skip: offset } : {}),
      select: {
        id: true,
        title: true,
        icon: true,
        createdAt: true,
        updatedAt: true,
        locked: true,
        createdBy: { select: { name: true } },
        formResponse: { select: { anonymous: true } },
        propertyValues: projection(direct),
      },
    }),
    direct ? prisma.page.count({ where }) : undefined,
  ]);
  run.seen.set("databaseView/" + view.id, view.updatedAt.toISOString());
  for (const field of properties)
    run.seen.set("property/" + field.id, field.updatedAt.toISOString());
  const rows = loaded.map((row) => ({
    id: row.id,
    title: row.title,
    icon: row.icon,
    locked: row.locked,
    propertyValues: row.propertyValues,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    createdByName: row.formResponse?.anonymous ? null : row.createdBy.name,
  }));
  const filtered =
    direct || view.type === "FORM"
      ? rows
      : inViewOrder(
          applyView(rows, fields, { ...config, groupByPropertyId: null })
            .rows as typeof rows,
          order,
        );
  const partial =
    !!included &&
    ((scope !== "selected" && !!active?.partial) ||
      loaded.length < included.length);
  const total = fullCount ?? filtered.length;
  async function hydrate(part: typeof rows) {
    if (!part.length || direct) return;
    const cells = await prisma.page.findMany({
      where: { ...where, id: { in: part.map((row) => row.id) } },
      select: { id: true, updatedAt: true, propertyValues: projection(true) },
    });
    const byId = new Map(cells.map((row) => [row.id, row]));
    for (const row of part) {
      const current = byId.get(row.id);
      check(
        current && current.updatedAt.toISOString() === row.updatedAt,
        "The view changed. Query again.",
      );
      row.propertyValues = current.propertyValues;
    }
  }
  const names = new Map(properties.map((p) => [p.id, p.name]));
  const summary = {
    viewId: view.id,
    databaseId,
    title: view.name,
    type: layoutOf(view),
    scope,
    partial,
    total,
    ...(partial
      ? {
          notice:
            "Partial result. Do not report totals as applying to the entire database.",
        }
      : {}),
  };
  if (view.type === "MAP" && args.includeRows !== true) {
    const field = mapField(properties, config.placePropertyId);
    const { pins, missing, extra } = mapPins(filtered, field);
    const page = pins.slice(offset, offset + size);
    const output = resultWindow(
      page.map(({ row, place }) => ({
        rowId: row.id,
        title: row.title,
        locked: row.locked,
        ...place,
      })),
      args,
      pins.length,
    );
    const pinRows = page
      .slice(0, output.pagination.part ? 1 : output.items.length)
      .map((pin) => pin.row);
    await hydrate(pinRows);
    rememberCells(run, pinRows);
    return {
      ...summary,
      placePropertyId: field?.id,
      mapBy: field?.name,
      limit: MAX_PINS,
      mapped: pins.length,
      withoutPlace: missing.length,
      beyondLimit: extra.length,
      pins: output.items,
      ...output.pagination,
    };
  }
  if (view.type === "CHART" && args.includeRows !== true) {
    const plot = buildPlot({
      rows: filtered,
      properties: fields,
      kind: chartKind(config.chartType),
      options: config.chart ?? {},
      groupBy: config.groupByPropertyId,
      aggregate: config.chartAggregate as AggregationFn,
      weekStart: active?.weekStart ?? 1,
      locale: active?.locale ?? "en",
    });
    const points = plot.data.flatMap((group) =>
      group.points.map((point) => ({
        label: point.label,
        value: point.value,
        display: point.display,
        rows: point.rows.length,
      })),
    );
    const output = resultWindow(
      points.slice(offset, offset + size),
      args,
      points.length,
    );
    return {
      ...summary,
      ...(plot.truncated
        ? {
            truncated: true,
            notice:
              "This chart shows at most 200 groups and 50 subgroups. Read underlying rows with includeRows=true.",
          }
        : {}),
      axis: plot.axis?.name,
      split: plot.split?.name,
      measure: plot.value?.name,
      aggregate: plot.fn,
      cumulative: plot.running,
      chartTotal: plot.total,
      plottedGroups: points.length,
      points: output.items,
      ...output.pagination,
    };
  }
  const page = direct ? filtered : filtered.slice(offset, offset + size);
  await hydrate(page);
  const output = resultWindow(
    page.map((row) => ({
      rowId: row.id,
      title: row.title,
      locked: row.locked,
      ...(view.type === "FORM"
        ? {
            submittedAt: row.createdAt,
            respondent: row.createdByName ?? "Anonymous",
          }
        : {}),
      cells: row.propertyValues.map((cell) => ({
        propertyId: cell.propertyId,
        name: names.get(cell.propertyId),
        value: cell.value,
      })),
    })),
    args,
    total,
  );
  rememberCells(
    run,
    page.slice(0, output.pagination.part ? 1 : output.items.length),
  );
  return { ...summary, rows: output.items, ...output.pagination };
}
