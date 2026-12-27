import {
  chartKinds,
  chartPeriods,
  chartSorts,
  type ChartKind,
  type Period,
} from "@/lib/chart-options";
import type { VisualState } from "./spec";

export const liveFields = [
  "TEXT",
  "NUMBER",
  "DATE",
  "STATUS",
  "SELECT",
  "MULTI_SELECT",
  "CHECKBOX",
] as const;
export const liveAggregates = [
  "count",
  "sum",
  "average",
  "min",
  "max",
  "median",
] as const;
export type LiveChart = {
  databaseId: string;
  /** Optional saved view. Never derived from mutable interaction state. */
  viewId?: string;
  chart: ChartKind;
  axis?: string;
  value?: string;
  split?: string;
  aggregate: (typeof liveAggregates)[number];
  period: Period;
  sort: (typeof chartSorts)[number];
  labels: boolean;
};

export type LiveField = { id: string; name: string; type: string };
const keys = [
  "axis",
  "value",
  "split",
  "chart",
  "aggregate",
  "period",
  "sort",
  "labels",
];
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
export function dataKey(v: unknown): v is string {
  return (
    typeof v === "string" &&
    /^[\w-]{1,128}$/.test(v) &&
    !Object.hasOwn(Object.prototype, v)
  );
}

/** Declarative link. Only the source may select a database. Interactions can
 * change fields and presentation, never add queries, URLs or actions. */
export function readLiveChart(
  source: unknown,
  state?: VisualState | null,
): LiveChart | null {
  if (typeof source !== "string" || source.length > 4096) return null;
  let input: unknown;
  try {
    input = JSON.parse(source);
  } catch {
    return null;
  }
  if (
    !isObject(input) ||
    !dataKey(input.databaseId) ||
    (Object.hasOwn(input, "viewId") && !dataKey(input.viewId)) ||
    Object.keys(input).some(
      (k) => k !== "databaseId" && k !== "viewId" && !keys.includes(k),
    )
  )
    return null;
  const get = (key: string) =>
    state && Object.hasOwn(state, key) ? state[key] : input[key];
  const column = (value: unknown) =>
    typeof value === "string" && value.trim() && value.length <= 500
      ? value.trim()
      : undefined;
  for (const key of ["axis", "value", "split"])
    if (get(key) != null && !column(get(key))) return null;
  const axis = column(get("axis")),
    value = column(get("value")),
    split = column(get("split"));
  const chart = chartKinds.find((v) => v === (get("chart") ?? "vertical"));
  const period = chartPeriods.find((v) => v === (get("period") ?? "day"));
  const aggregate = liveAggregates.find(
    (v) => v === (get("aggregate") ?? (value ? "sum" : "count")),
  );
  const sort = chartSorts.find((v) => v === (get("sort") ?? "manual"));
  const labels = get("labels") ?? false;
  if (
    !chart ||
    !period ||
    !aggregate ||
    !sort ||
    typeof labels !== "boolean" ||
    (!value && aggregate !== "count")
  )
    return null;
  return {
    databaseId: input.databaseId,
    ...(dataKey(input.viewId) ? { viewId: input.viewId } : {}),
    chart,
    axis,
    split,
    value: aggregate === "count" ? undefined : value,
    aggregate,
    period,
    sort,
    labels,
  };
}

export function liveState(config: LiveChart): VisualState {
  const { chart, period, aggregate, sort, labels, axis, value, split } = config;
  return {
    chart,
    period,
    aggregate,
    sort,
    labels,
    axis: axis ?? null,
    value: value ?? null,
    split: split ?? null,
  };
}

export function canSplit(chart: ChartKind) {
  return chart === "vertical" || chart === "bar" || chart === "line";
}

/** Bind a name exactly once. A missing, ambiguous or changed column is not a
 * reason to silently plot an unrelated value. */
export function bindLiveChart(config: LiveChart, fields: LiveField[]) {
  const resolve = (label: string | undefined) => {
    if (!label) return;
    const id = fields.find((field) => field.id === label);
    if (id) return id;
    const found = fields.filter(
      (field) => field.name.trim().toLowerCase() === label.toLowerCase(),
    );
    if (found.length === 1) return found[0];
  };
  const axis = config.axis
    ? resolve(config.axis)
    : (fields.find((field) =>
        ["STATUS", "SELECT", "MULTI_SELECT"].includes(field.type),
      ) ??
      fields.find((field) => field.type === "DATE") ??
      fields[0]);
  const split = resolve(config.split),
    value = resolve(config.value);
  if (
    (config.chart !== "number" && !axis) ||
    (config.value && value?.type !== "NUMBER") ||
    (config.split &&
      canSplit(config.chart) &&
      (!split || axis?.id === split.id))
  )
    return null;
  return { ...config, axis: axis?.id, split: split?.id, value: value?.id };
}
