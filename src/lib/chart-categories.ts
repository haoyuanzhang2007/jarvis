import type { ChartFilter, Period } from "./chart-options";
import { dayIndex, dayKey } from "./calendar-schedule";
import { validDay } from "./date-draft";

export type ChartRow = {
  title: string;
  id: string;
  propertyValues: {propertyId: string; value: unknown}[];
  createdAt?: string;
  updatedAt?: string;
  createdByName?: string | null;
  lastEditedByName?: string | null;
};
export type ChartField = {
  id: string;
  name: string;
  type: string;
  config?: {
    primary?: boolean;
    options?: { id: string; name: string; color?: string }[];
    format?: string;
    currency?: string;
  } | null;
};
export type Bucket = { key: string; label: string; order?: number; color?: string };
export function chartCell(row: ChartRow, field?: ChartField) {
  if (!field) return true;
  if (field.config?.primary) return {text: row.title};
  if (field.type === "CREATED_TIME") return row.createdAt;
  if (field.type === "LAST_EDITED_TIME") return row.updatedAt;
  if (field.type === "CREATED_BY") return row.createdByName;
  if (field.type === "LAST_EDITED_BY") return row.lastEditedByName;
  return row.propertyValues.find(cell => cell.propertyId === field.id)?.value;
}

export function bucketDay(day: string, period: Period, weekStart: number) {
  if (!validDay(day)) return "";
  switch (period) {
    case "year": return day.slice(0, 4);
    case "quarter": return day.slice(0,4) + " Q" + Math.ceil(Number(day.slice(5,7))/3);
    case "month": return day.slice(0,7);
    case "week": {
      const id = dayIndex(day);
      return dayKey(id - ((id + 4 - weekStart) % 7 + 7) % 7);
    }
    default: return day;
  }
}
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const missing = { key: "", label: "Empty" };
const distinct = (values: unknown) => Array.isArray(values) ? Array.from(new Set(values.map(text).filter(Boolean))) : [];
export function dateDimension(field?: ChartField) {
  return !!field && ["DATE","CREATED_TIME","LAST_EDITED_TIME"].includes(field.type);
}
export function categories(row: ChartRow, field: ChartField | undefined, period: Period, weekStart: number): Bucket[] {
  if (!field) return [{key:"all", label:"All"}];
  const raw = chartCell(row, field);
  const cell = raw && typeof raw === "object" ? raw as Record<string,unknown> : {};
  if (field.type === "CHECKBOX") {
    const on = raw === true || cell.checked === true;
    return [{key: on ? "1" : "0", label: on ? "Checked" : "Unchecked", order: Number(on)}];
  }
  if (field.type === "SELECT" || field.type === "STATUS" || field.type === "MULTI_SELECT") {
    const options = field.config?.options ?? [];
    const ids = new Set(distinct(field.type === "MULTI_SELECT" ? cell.optionIds : [cell.optionId]));
    const choices = options.flatMap((option, order) => ids.has(option.id) ?
      [{key:option.id,label:option.name,color:option.color,order}] : []);
    return choices.length ? choices : [missing];
  }
  if (field.type === "PEOPLE") {
    const names = distinct(cell.names);
    return names.length ? names.map(label => ({key:label, label})) : [missing];
  }
  if (dateDimension(field)) {
    const label = bucketDay((text(raw) || text(cell.start)).slice(0,10),period,weekStart);
    return label ? [{key:label,label}] : [missing];
  }
  if (field.type === "NUMBER") {
    const amount = typeof raw === "number" ? raw : cell.number;
    return typeof amount === "number" && Number.isFinite(amount) ?
      [{key:String(amount),label:String(amount),order:amount}] : [missing];
  }
  const label = text(raw) || text(cell.text) || text(cell.value) || text(cell.url) ||
    (field.type === "UNIQUE_ID" && typeof cell.number === "number" ? String(cell.number) : "");
  return label ? [{key:label,label}] : [missing];
}

export function applyChartFilter<T extends ChartRow>(rows: T[], properties: ChartField[], filter: ChartFilter) {
  const clauses = filter.tests.map(test => ({field:properties.find(p => p.id === test.field), allowed:new Set(test.keys)}));
  if (clauses.some(c => !c.field)) return [];
  return rows.filter(row => clauses.every(c =>
    categories(row,c.field,filter.period,filter.weekStart).some(bucket => c.allowed.has(bucket.key))));
}
