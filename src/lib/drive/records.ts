import { PropertyType, ViewType, PageType } from "@prisma/client";
import { z } from "zod";
import { parsePageContent } from "@/lib/validation";
import { fileKeyFromUrl } from "@/lib/asset-key";
import { ensure, type Row, type Rows } from "./format";
export const normalized = "_jarvis_";
const id = z.string().regex(/^[\w-]{1,120}$/);
const date = z.string().datetime();
const text = z.string().nullable();
const value = z.json().nullable();
const page = z.strictObject({
  id,
  parentId: id.nullable(),
  subOfId: id.nullable(),
  type: z.enum(PageType),
  title: z.string(),
  icon: text,
  coverUrl: text,
  fullWidth: z.boolean(),
  smallText: z.boolean(),
  font: z.string(),
  lineSpacing: z.string(),
  locked: z.boolean(),
  schemaLocked: z.boolean(),
  content: value,
  position: z.number(),
  isFavorite: z.boolean(),
  isArchived: z.boolean(),
  createdAt: date,
});
const property = z.strictObject({
  id,
  databasePageId: id,
  name: z.string(),
  type: z.enum(PropertyType),
  config: value,
  position: z.number(),
  createdAt: date,
});
const view = property.extend({ type: z.enum(ViewType) });
const cell = z.strictObject({ propertyId: id, pageId: id, value });
const source = z.strictObject({ hostId: id, sourceId: id });
const comment = z.strictObject({
  id,
  pageId: id,
  parentId: id.nullable(),
  body: z.string(),
  blockId: text,
  quote: text,
  anchorFrom: z.number().int().nullable(),
  anchorTo: z.number().int().nullable(),
  anchorRanges: value,
  propertyId: text,
  resolved: z.boolean(),
  createdAt: date,
});
const asset = z.strictObject({
  id,
  pageId: id,
  name: z.string(),
  url: z.string(),
  mimeType: text,
  size: z.number().int().nullable(),
  createdAt: date,
});
const favorite = z.strictObject({ pageId: id });
export const tables = {
  page,
  property,
  view,
  value: cell,
  source,
  comment,
  asset,
  favorite,
};
export type Kind = keyof typeof tables;
export const recordKey = (kind: Kind, r: Row) =>
  kind +
  ":" +
  (kind === "value"
    ? r.propertyId + "-" + r.pageId
    : kind === "source"
      ? r.hostId + "-" + r.sourceId
      : kind === "favorite"
        ? r.pageId
        : r.id);
export function references(rows: Rows) {
  const names = new Set<string>();
  for (const row of rows.values()) {
    const str = JSON.stringify(row);
    for (const m of str.matchAll(/\/api\/files\/_jarvis_\/([\w.-]+)/g)) {
      const name = m[1].replace(/\.$/, "");
      ensure(
        fileKeyFromUrl("/api/files/" + normalized + "/" + name, normalized) &&
          name !== "." &&
          name.length <= 255,
      );
      names.add(name);
    }
  }
  return names;
}

export function verifyRows(rows: Rows) {
  for (const [key, row] of rows) {
    const kind = key.split(":")[0] as Kind;
    ensure(
      Object.hasOwn(tables, kind) &&
        key === recordKey(kind, row) &&
        tables[kind].safeParse(row).success,
    );
    if (kind === "page" && row.content != null)
      ensure(parsePageContent(JSON.stringify(row.content)).ok, "invalid");
    if (kind === "asset") ensure(fileKeyFromUrl(String(row.url), normalized));
    for (const k of [
      "parentId",
      "subOfId",
      "databasePageId",
      "pageId",
      "hostId",
      "sourceId",
    ]) {
      if (!row[k]) continue;
      const parent = rows.get(
        (kind === "comment" && k === "parentId" ? "comment:" : "page:") +
          row[k],
      );
      ensure(
        parent &&
          (!(kind === "comment" && k === "parentId") ||
            parent.pageId === row.pageId),
        "relation",
      );
    }
    if (kind === "value")
      ensure(rows.has("property:" + row.propertyId), "relation");
  }
  for (const prefix of ["page:", "comment:"]) {
    const checked = new Set<string>();
    for (const k of rows.keys()) {
      if (!k.startsWith(prefix)) continue;
      const seen = new Set<string>();
      let next = k;
      while (!checked.has(next)) {
        ensure(!seen.has(next), "relation");
        seen.add(next);
        const parent = rows.get(next)?.parentId;
        if (!parent) break;
        next = prefix + parent;
      }
      for (const key of seen) checked.add(key);
    }
  }
}

export type Page = z.infer<typeof page>;
export type Column = z.infer<typeof property>;
export type View = z.infer<typeof view>;
export type Comment = z.infer<typeof comment>;
export type Asset = z.infer<typeof asset>;
