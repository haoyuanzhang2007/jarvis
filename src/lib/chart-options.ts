import { TAG_PALETTE, type TagHue } from "./design-tokens";
import { AGGREGATION_FUNCTIONS, type AggregationFn } from "./aggregations";

export const chartKinds = ["vertical", "bar", "line", "donut", "number", "pie"] as const;
export type ChartKind = typeof chartKinds[number];
export const chartPeriods = ["day","week","month","quarter","year"] as const;
export type Period = typeof chartPeriods[number];
export const chartSizes = ["small","medium","large","xl"] as const;
export const chartHeights = {small: 220, medium: 316, large: 414, xl: 530};
export const chartSorts = ["manual", "ascending", "descending", "highest", "lowest"] as const;
export type ChartOptions = {
  axis?: string;
  value?: string;
  split?: string;
  period?: Period;
  height?: typeof chartSizes[number];
  palette?: "auto" | "colorful" | TagHue;
  sort?: typeof chartSorts[number];
  omitZeros?: boolean;
  omitEmpty?: boolean;
  cumulative?: boolean;
  legend?: boolean;
  grid?: boolean;
  names?: boolean;
  labels?: boolean;
  percent?: boolean;
  smooth?: boolean;
  gradient?: boolean;
  center?: boolean;
  byValue?: boolean;
  hidden?: string[];
};

export const chartFields = ["TEXT", "NUMBER", "DATE", "STATUS", "SELECT", "MULTI_SELECT", "CHECKBOX",
  "EMAIL", "URL", "PHONE", "UNIQUE_ID", "PEOPLE", "CREATED_TIME", "LAST_EDITED_TIME", "CREATED_BY", "LAST_EDITED_BY"];
export const chartMeasures = ["NUMBER", "CHECKBOX", "DATE", "TEXT", "SELECT", "STATUS", "MULTI_SELECT", "PEOPLE", "EMAIL", "URL", "PHONE"];
export function chartKind(raw: unknown) {
  return chartKinds.find(kind => kind === raw) ?? "vertical";
}
export function chartAggregate(raw: unknown, type?: string): AggregationFn {
  if (!type) return "count";
  const allowed = chartFunctions(type);
  return allowed.find(f => f.id === raw)?.id ?? (type === "NUMBER" ? "sum" : "countValues");
}
export function chartFunctions(type: string) {
  return AGGREGATION_FUNCTIONS.filter(f => {
    if (["countValues","countEmpty","percentEmpty"].includes(f.id)) return true;
    if (f.id === "percentChecked") return type === "CHECKBOX";
    return type === "NUMBER" && f.id !== "count";
  });
}

function record(value: unknown): Record<string,unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : null;
}
function key(value: unknown): value is string {
  return typeof value === "string" && /^[\w-]{1,128}$/.test(value) && !Object.hasOwn(Object.prototype, value);
}
function choice<T extends string>(input: unknown, list: readonly T[]) {
  return list.find(value => value === input);
}

export function chartOptions(raw: unknown): ChartOptions | undefined {
  const input = record(raw);
  if (!input) return;
  const result: ChartOptions = {};
  for (const name of ["axis","value","split"] as const) {
    const field = input[name];
    if (key(field)) result[name] = field;
  }
  if (result.axis === result.split) delete result.split;
  const period = choice(input.period, chartPeriods);
  if (period) result.period = period;
  const height = choice(input.height, chartSizes);
  if (height) result.height = height;
  const sort = choice(input.sort, chartSorts);
  if (sort) result.sort = sort;
  const palette = choice(input.palette, ["auto", "colorful", ...TAG_PALETTE] as const);
  if (palette) result.palette = palette;
  for (const name of ["omitZeros","omitEmpty","cumulative","legend","grid","names","labels","percent",
    "smooth","gradient","center","byValue"] as const) {
    if (typeof input[name] === "boolean") result[name] = input[name];
  }
  if (Array.isArray(input.hidden)) {
    const hidden = Array.from(new Set(input.hidden.filter((v): v is string =>
      typeof v === "string" && v.length > 0 && v.length <= 256))).slice(0,200);
    if (hidden.length) result.hidden = hidden;
  }
  return Object.keys(result).length ? result : undefined;
}

/** Drilldowns select categories, not page IDs. A new row with the same
 * value belongs to a saved breakdown automatically. */
export type ChartFilter = {
  label: string;
  period: Period;
  weekStart: number;
  tests: { field: string; keys: string[] }[];
};
export function chartFilter(raw: unknown): ChartFilter | undefined {
  const input = record(raw);
  const period = choice(input?.period, chartPeriods);
  if (!input || !period || typeof input.label !== "string" || !Array.isArray(input.tests) ||
    !input.tests.length || input.tests.length > 2 || !Number.isInteger(input.weekStart) ||
    Number(input.weekStart)<0 || Number(input.weekStart)>6) return;
  const tests: ChartFilter["tests"] = [];
  for (const test of input.tests) {
    const item = record(test);
    if (!item || !key(item.field) || !Array.isArray(item.keys) || !item.keys.length || item.keys.length > 200 ||
        !item.keys.every(v => typeof v === "string" && v.length <= 256)) return;
    tests.push({field: item.field, keys: Array.from(new Set(item.keys))});
  }
  return {label: input.label.slice(0,128),period,weekStart:Number(input.weekStart),tests};
}
