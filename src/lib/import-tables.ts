import { z } from "zod";
import type { InferredColumnType } from "./csv-mapping";
import { MAX_TEXT_BYTES } from "./agent-files";

export const MAX_TABLE_BYTES = MAX_TEXT_BYTES * 6;
export const importTypes = [
  "text",
  "number",
  "date",
  "checkbox",
  "select",
  "url",
  "email",
] as const satisfies readonly InferredColumnType[];
export type DestinationField = {
  id: string;
  name: string;
  type: string;
  primary: boolean;
};
export type TableKind = "csv" | "xlsx" | "asana";
const ident = z.string().min(1).max(120);
const heading = z.string().trim().min(1).max(80);
const newColumn = z.object({ name: heading, type: z.enum(importTypes) });
const mappedColumn = z.object({
  id: ident,
  name: heading,
  type: z.string().max(32),
});
const common = z.object({
  workspaceId: ident,
  source: z.enum(["csv", "xlsx", "asana"]),
  rows: z
    .array(z.array(z.string().max(100000)).min(1).max(200))
    .min(1)
    .max(5000),
});
export const tableImportSchema = z
  .discriminatedUnion("action", [
    common.extend({
      action: z.literal("create"),
      parentId: ident.nullable(),
      title: z.string().trim().min(1).max(200),
      columns: z.array(newColumn).min(1).max(200),
    }),
    common.extend({
      action: z.literal("append"),
      databaseId: ident,
      columns: z.array(mappedColumn).min(1).max(200),
    }),
  ])
  .refine(
    ({ columns, rows }) =>
      rows.length * columns.length <= 100000 &&
      rows.every((row) => row.length === columns.length) &&
      rows.some((row) => row.some((value) => value.trim())) &&
      new Set(columns.map((c) => c.name.trim().toLowerCase())).size ===
        columns.length &&
      !rows.some((row) => row.some((value) => value.includes("\0"))),
  );
export function tableProblem(rows: string[][]) {
  if (rows.length < 2 || !rows[0]?.length)
    return "Choose a table with a header and at least one row.";
  const width = rows[0].length;
  if (rows.length > 5001 || width > 200 || width * (rows.length - 1) > 100000)
    return "Use up to 5,000 rows, 200 columns and 100,000 cells.";
  if (
    rows.some(
      (row) => row.length > width && row.slice(width).some((v) => v.trim()),
    )
  )
    return "A data row has more columns than the header.";
  if (
    rows.some((row) => row.some((s) => s.length > 100000 || s.includes("\0")))
  )
    return "A cell is too large or contains invalid characters.";
}

export function mapExistingColumns(
  headers: string[],
  fields: DestinationField[],
) {
  const active = new Set<string>();
  const matched = headers.map((h) => {
    const field = fields.find(
      (f) => h.trim().toLowerCase() === f.name.trim().toLowerCase(),
    );
    if (!field || active.has(field.id)) return "";
    active.add(field.id);
    return field.id;
  });
  const title = fields.find((field) => field.primary);
  if (title && !active.has(title.id) && !matched[0]) matched[0] = title.id;
  return matched;
}
export function uniqueHeaders(headers: string[]) {
  const used = new Set<string>();
  return headers.map((header, i) => {
    const base = (header.trim() || "Column " + (i + 1)).slice(0, 80);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const suffix = " " + n;
      name = base.slice(0, 80 - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  });
}
