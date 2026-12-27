import type { PropertyType } from "@prisma/client";
import { canonicalJson } from "./page-snapshots";

export type CellDelta = { rowId: string; before: unknown; after: unknown };
export type EditMode = "set" | "add" | "remove" | "prefix" | "append";
export const batchFields: readonly PropertyType[] = [
  "TEXT",
  "NUMBER",
  "URL",
  "PHONE",
  "EMAIL",
  "PLACE",
  "SELECT",
  "STATUS",
  "MULTI_SELECT",
  "DATE",
  "CHECKBOX",
  "PEOPLE",
  "RELATION",
  "FILES",
];
type Row = { id: string; title: string; propertyValues: { propertyId: string; value: unknown }[] };
export type ColumnSpec = { id: string; type: PropertyType };
export const listKey = (type: PropertyType) =>
  type === "MULTI_SELECT"
    ? "optionIds"
    : type === "PEOPLE"
      ? "names"
      : type === "RELATION"
        ? "pageIds"
        : type === "FILES"
          ? "files"
          : null;
const read = (value: unknown, key: string) =>
  value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
function list(value: unknown, key: string): unknown[] {
  const items = read(value, key);
  return Array.isArray(items) ? items : [];
}

export function bulkDelta(rows: readonly Row[], field: ColumnSpec, next: unknown, mode: EditMode, primary = false) {
  const changes: CellDelta[] = [];
  for (const row of rows) {
    const before = primary
      ? { text: row.title }
      : (row.propertyValues.find((cell) => cell.propertyId === field.id)?.value ?? null);
    let after = next;
    const key = listKey(field.type);
    if (next !== null && (mode === "prefix" || mode === "append") && field.type === "TEXT") {
      const original = String(read(before, "text") ?? ""),
        added = String(read(next, "text") ?? "");
      after = { text: mode === "prefix" ? added + original : original + added };
    } else if (next !== null && key && (mode === "add" || mode === "remove")) {
      const original = list(before, key),
        delta = list(next, key);
      const identity = (item: unknown) => (key === "files" ? read(item, "url") : item);
      const existing = new Set(original.map(identity)),
        edits = new Set(delta.map(identity));
      const values =
        mode === "add"
          ? [...original, ...delta.filter((x) => !existing.has(identity(x)))]
          : original.filter((x) => !edits.has(identity(x)));
      if (!before && !values.length) continue;
      after = { [key]: values };
    }
    if (field.type === "DATE" && after && typeof after === "object") {
      const reminder = read(before, "reminder");
      if (typeof reminder === "string") after = { ...after, reminder };
    }
    if (canonicalJson(before) !== canonicalJson(after)) changes.push({ rowId: row.id, before, after });
  }
  return changes;
}

export const invertCellChanges = (changes: readonly CellDelta[]): CellDelta[] =>
  changes.map(({ rowId, before, after }) => ({ rowId, before: after, after: before }));
