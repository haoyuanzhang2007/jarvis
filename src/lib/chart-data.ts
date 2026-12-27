import { aggregate, type AggregationFn } from "./aggregations";
import { chartAggregate, chartFields, chartMeasures, type ChartFilter, type ChartKind, type ChartOptions } from "./chart-options";
import { categories, chartCell, dateDimension, type Bucket, type ChartField, type ChartRow } from "./chart-categories";
import type { ChartLimitOptions } from "./charts";
import { isTagHue, type TagHue } from "./design-tokens";

export type PlotRequest<T extends ChartRow> = {
  rows: T[]; properties: ChartField[]; kind: ChartKind; options: ChartOptions;
  groupBy?: string | null; aggregate?: AggregationFn;
  weekStart: number; locale: string;
  limit?: ChartLimitOptions;
};
export type PlotPoint<T extends ChartRow> = {
  key: string; label: string; value: number | null; display: string; hue: TagHue;
  rows: T[]; filter?: ChartFilter;
};
type Column<T extends ChartRow> = Bucket & { items:T[]; keys:string[] };
const colors: TagHue[] = ["blue","orange","green","purple","pink","yellow","teal","red","brown","gray"];

export function chartDimensions(properties: ChartField[], kind: ChartKind, options: ChartOptions, groupBy?: string | null) {
  const fields = properties.filter(p => chartFields.includes(p.type));
  const allowed = properties.filter(p => chartMeasures.includes(p.type));
  const axis = kind === "number" || options.axis === "all" ? undefined :
    fields.find(p => p.id === (options.axis ?? groupBy)) ??
    fields.find(p => ["STATUS", "SELECT", "MULTI_SELECT"].includes(p.type)) ??
    fields.find(p => p.type === "DATE") ?? fields[0];
  const value = allowed.find(p => p.id === options.value);
  const split = ["number","pie","donut"].includes(kind) ? undefined : fields.find(p => p.id === options.split && p.id !== axis?.id);
  return { fields, allowed, axis, value, split };
}

function color(bucket: Bucket, i: number, options: ChartOptions): TagHue {
  if (isTagHue(options.palette)) return options.palette;
  if (options.palette !== "colorful" && isTagHue(bucket.color)) return bucket.color;
  return colors[i % colors.length];
}

function unique<T extends ChartRow>(rows: T[][]) {
  const result = new Map<string,T>();
  for (const list of rows) for (const row of list) result.set(row.id,row);
  return [...result.values()];
}

export function buildPlot<T extends ChartRow>(request: PlotRequest<T>) {
  const { rows, properties, options, kind, groupBy, locale, weekStart, limit } = request;
  const {axis, split, value} = chartDimensions(properties, kind, options, groupBy);
  const period = options.period ?? "day";
  const zh = locale.startsWith("zh");
  const fn = chartAggregate(request.aggregate, value?.type);
  const fmt = value?.config?.format;
  const asAmount = fn !== "countValues" && fn !== "countEmpty" && !fn.startsWith("percent");
  const optionsForValue = asAmount && (fmt === "currency" || fmt === "percent")
    ? {showAs: fmt, currency: value?.config?.currency} as const : {};
  const summarize = (items:T[]) => aggregate(items.map(row => chartCell(row, value)), fn, optionsForValue);
  const groups = new Map<string,Column<T>>();
  const series = new Map<string, Bucket>();
  const membership = new Map<string, Set<string>>();
  const hidden = new Set(options.hidden);
  const labelFor = (field: ChartField | undefined, bucket: Bucket) => {
    if (!bucket.key) return zh ? "空" : "Empty";
    if (field?.type === "CHECKBOX" && zh) return bucket.key === "1" ? "已勾选" : "未勾选";
    if (!field) return zh ? "全部" : "All";
    return bucket.label;
  };
  const add = (bucket: Bucket) => {
    if (!groups.has(bucket.key)) groups.set(bucket.key, {...bucket, label:labelFor(axis,bucket), items:[],keys:[bucket.key]});
    return groups.get(bucket.key)!;
  };
  if (!options.omitZeros && rows.length) {
    axis?.config?.options?.forEach((option,order) => add({key:option.id,label:option.name,color:option.color,order}));
  }
  for (const row of rows) {
    const matches = categories(row,axis,period,weekStart);
    for (const bucket of matches) {
      if (!bucket.key && options.omitEmpty) continue;
      add(bucket).items.push(row);
    }
    if (split) {
      const sub = categories(row, split, period, weekStart);
      membership.set(row.id,new Set(sub.map(item => item.key)));
      for (const item of sub) if (!series.has(item.key)) series.set(item.key,{...item,label:labelFor(split,item)});
    }
  }
  const sort = options.sort ?? (dateDimension(axis) ? "ascending" : "manual");
  const sortedByValue = sort === "highest" || sort === "lowest";
  const running = !!options.cumulative && sort === "ascending" && (fn === "sum" || fn === "count") && !["pie","donut","number"].includes(kind);
  const totals = new Map([...groups].map(([k,g])=>[k, summarize(g.items).value]));
  let columns = [...groups.values()].filter(group =>
    (!options.omitZeros || !!totals.get(group.key)) && !(["pie","donut"].includes(kind) && (totals.get(group.key) ?? 0) <= 0));
  const compare = (a:Column<T>, b:Column<T>) => {
    if (sortedByValue) {
      const va = totals.get(a.key);
      const vb = totals.get(b.key);
      if (va == null || vb == null) return va == null ? (vb == null ? 0 : 1) : -1;
      return (va-vb) * (sort === "lowest" ? 1 : -1);
    }
    if (sort === "manual") return (a.order ?? Infinity) - (b.order ?? Infinity) || 0;
    if (!a.key || !b.key) return Number(!!b.key) - Number(!!a.key);
    return a.label.localeCompare(b.label,locale,{numeric:true}) * (sort === "ascending" ? 1 : -1);
  };
  columns.sort(compare);
  if (limit && limit.limit > 0 && Number.isFinite(limit.limit) && limit.limit < columns.length) {
    const top = [...columns].sort((a,b) => (totals.get(b.key) ?? 0) - (totals.get(a.key) ?? 0));
    const rest = top.slice(Math.floor(limit.limit));
    columns = top.slice(0,Math.floor(limit.limit));
    columns.push({key:"other:"+rest.length,label:limit.otherLabel || (zh ? "其他" : "Other"),
      items:unique(rest.map(c=>c.items)),keys:rest.flatMap(c=>c.keys)});
  }
  const truncated = columns.length > 200 || series.size > 50;
  columns = columns.slice(0,200);
  const seriesList = [...series.values()].slice(0,50);
  // Stable fallback colors also survive omitting zero categories in a donut.
  // Use each category's original slot, never its current sorted position.
  const slots = new Map([...(split ? series : groups).keys()].map((key,index) => [key,index]));
  const palette = (split ? seriesList : columns).map((bucket,i) =>
    ({key:bucket.key, label:bucket.label, hue:color(bucket,slots.get(bucket.key) ?? i,options), hidden:hidden.has(bucket.key)}));
  const active = palette.filter(item => !item.hidden);
  const visible = split ? columns : columns.filter(group => !hidden.has(group.key));
  const data = visible.map((column, i) => {
    const members = running ? visible.slice(0,i+1) : [column];
    const sources = running ? unique(members.map(group => group.items)) : column.items;
    const entries = split ? active : [active[i]];
    const points: PlotPoint<T>[] = entries.map(entry => {
      const items = split ? sources.filter(row => membership.get(row.id)?.has(entry.key)) : sources;
      const result = summarize(items);
      const tests = [];
      if (axis) tests.push({field:axis.id, keys:members.flatMap(group=>group.keys)});
      if (split) tests.push({field:split.id,keys:[entry.key]});
      const label = split ? column.label + " · " + entry.label : column.label;
      const filter = tests.length && tests.every(test => test.keys.length <= 200 && test.keys.every(key=>key.length<=256)) ?
        {label, tests, period, weekStart} : undefined;
      return {key:entry.key, label, hue:entry.hue, rows:items, filter, ...result};
    });
    return {key:column.key, label:column.label, points};
  });
  const total = summarize(unique(data.flatMap(group => group.points.map(point=>point.rows))));
  return { data, total, fn, axis, split, value, palette, active, truncated, running };
}
export type Plot<T extends ChartRow = ChartRow> = ReturnType<typeof buildPlot<T>>;

