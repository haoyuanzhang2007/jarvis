import { Prisma, type Page, type Property } from "@prisma/client";
import { formatCell, type QueryProperty } from "@/lib/database-query";
import { validateCell } from "@/lib/cell-validation";
import { primaryColumn } from "@/lib/database-primary";
import { normalizeRelationConfig, normalizeRelationPageIds } from "@/lib/relation-config";
import { normalizeGeo, parseGeo } from "@/lib/geo";
import { parseDateValue } from "@/lib/date-range";
import { sanitizeHref } from "@/lib/validation";
import { type Journal, type Writer } from "./journal";
import { check, asObject, editable, json, str, ToolError, changePreview } from "./common";
import { patchPage } from "./pages";

export async function database(j: Journal, id: string, schema = false) {
  const page = await editable(j.tx, j.run, id);
  check(page.type === "DATABASE", "Database not found.");
  if (schema) check(!page.schemaLocked, "This database structure is locked.");
  return page;
}

export function propertyByName(properties: Property[], key: string) {
  const byId = properties.find(p => p.id === key);
  if (byId) return byId;
  const matches = properties.filter(p => p.name.toLowerCase() === key.trim().toLowerCase());
  check(matches.length === 1, "Property not found or ambiguous. Check get_database_schema.");
  return matches[0];
}

export function optionId(property: Property, input: unknown) {
  const options = asObject(property.config).options;
  check(Array.isArray(options), "Add options to this property first.");
  const candidates = options.map(asObject);
  const id = str(input).trim();
  const match = candidates.find(o => o.id === id) ?? candidates.find(o => str(o.name).toLowerCase() === id.toLowerCase());
  check(match?.id, "Choose an existing option name or id from get_database_schema.");
  return str(match.id);
}

const writable = new Set(["TEXT", "AI_AUTOFILL", "EMAIL", "URL", "PHONE", "NUMBER", "CHECKBOX", "DATE", "SELECT", "STATUS",
  "MULTI_SELECT", "PEOPLE", "PLACE", "RELATION"]);

export function encodeCell(property: Property, input: unknown): unknown {
  check(writable.has(property.type), "This property is computed or managed by the app.");
  if (input === null || input === "") return null;
  const obj = asObject(input);
  switch (property.type) {
    case "TEXT": case "AI_AUTOFILL": case "EMAIL": case "URL": case "PHONE": {
      const text = obj.text ?? input;
      check(typeof text === "string" && text.length <= 100000, "Expected a text value.");
      if (property.type === "URL") check(sanitizeHref(text), "Invalid URL.");
      return { text };
    }
    case "NUMBER": {
      const raw = obj.number ?? input;
      check(typeof raw === "number" || (typeof raw === "string" && raw.trim()), "Expected a number.");
      const number = Number(raw);
      check(Number.isFinite(number), "Expected a finite number.");
      return { number };
    }
    case "CHECKBOX": {
      const raw = obj.checked ?? input;
      check(raw === "true" || raw === "false" || typeof raw === "boolean", "Expected true or false.");
      return { checked: raw === true || raw === "true" };
    }
    case "DATE": {
      const parsed = parseDateValue(typeof input === "string" ? { start: input } : input);
      check(parsed.ok, "Supply a valid ISO date or date range.");
      return parsed.value;
    }
    case "PLACE": {
      const parsed = parseGeo(input);
      check(parsed.ok, "Supply coordinates for this location.");
      check(!parsed.value.label || parsed.value.label.length<=500, "Choose a shorter place name.");
      return normalizeGeo(parsed.value);
    }
    case "SELECT": case "STATUS": return { optionId: optionId(property, obj.optionId ?? input) };
    case "MULTI_SELECT": {
      const ids = obj.optionIds ?? input;
      check(Array.isArray(ids) && ids.length <= 100, "Supply an array of option ids.");
      return { optionIds: [...new Set(ids.map(id => optionId(property, id)))] };
    }
    case "PEOPLE": {
      const names = obj.names ?? (typeof input === "string" ? [input] : input);
      check(Array.isArray(names) && names.length <= 100 && names.every(name => typeof name === "string" && name.length <= 128));
      return { names: [...new Set(names)] };
    }
    case "RELATION": {
      const rel = normalizeRelationConfig(property.config);
      const pageIds = normalizeRelationPageIds(Array.isArray(input) ? { pageIds: input } : input, true);
      check(pageIds && pageIds.length <= 100 && (rel.multi || pageIds.length <= 1), "Invalid row id list.");
      return { pageIds };
    }
    default: throw new ToolError("Use the editor for this property.");
  }
}

async function put(j: Journal, pageId: string, propertyId: string, raw: unknown) {
  const key = { pageId, propertyId };
  const where = { propertyId_pageId: key };
  const before = await j.tx.propertyValue.findUnique({ where });
  const value = raw === null ? Prisma.DbNull : json(raw);
  const after = await j.tx.propertyValue.upsert({ where, create: { ...key, value }, update: { value } });
  j.record("propertyValue", before, after);
  return before?.value;
}

async function linkRows(j: Journal, row: Page, property: Property, value: unknown) {
  const config = normalizeRelationConfig(property.config);
  check(config.targetDatabaseId, "Configure the relation target first.");
  const target = await database(j, config.targetDatabaseId);
  const next = normalizeRelationPageIds(value, true) ?? [];
  check(!next.includes(row.id), "A row cannot link to itself.");
  const cell = await j.tx.propertyValue.findUnique({
    where: { propertyId_pageId: { propertyId: property.id, pageId: row.id } },
  });
  const current = normalizeRelationPageIds(cell?.value, true) ?? [];
  const linked = [...new Set([...current, ...next])];
  check(linked.length <= 200);
  const count = await j.tx.page.count({
    where: { id: { in: linked }, workspaceId: j.run.workspaceId, parentId: target.id, locked: false, deletedAt: null },
  });
  check(count === linked.length, "Every linked row must be available in the target database.");
  if (!config.inversePropertyId) return;
  const inverse = await j.tx.property.findFirst({
    where: { id: config.inversePropertyId, databasePageId: target.id, type: "RELATION" },
  });
  const back = normalizeRelationConfig(inverse?.config);
  check(inverse && back.targetDatabaseId === row.parentId && back.inversePropertyId === property.id, "Check the inverse relation.");
  for (const id of linked) {
    if (current.includes(id) === next.includes(id)) continue;
    const old = await j.tx.propertyValue.findUnique({
      where: { propertyId_pageId: { pageId: id, propertyId: inverse.id } },
    });
    const list = (normalizeRelationPageIds(old?.value, true) ?? []).filter(v => v !== row.id);
    if (next.includes(id)) list.push(row.id);
    check(back.multi || list.length <= 1, "This would replace another row's relation.");
    await put(j, id, inverse.id, { pageIds: list });
  }
}

export async function setCell(j: Journal, rowId: string, key: string, input: unknown, expectedDatabase?: string) {
  const limit=j.run.limit;
  if(limit){
    const scoped=await j.tx.page.findFirst({where:{
      workspaceId:j.run.workspaceId,id:rowId,parentId:{in:[...limit.databases]},deletedAt:null,
    },select:{id:true}});
    check(scoped,"Choose a row from a database in context.");
  }
  const row = await editable(j.tx, j.run, rowId);
  check(row.parentId && (!expectedDatabase || expectedDatabase === row.parentId), "Row not found.");
  const db = await database(j, row.parentId);
  const properties = await j.tx.property.findMany({ where: { databasePageId: db.id }, orderBy: { position: "asc" } });
  const property = propertyByName(properties, key);
  const seen = j.run.seen.get("property/" + property.id);
  check(!seen || seen === property.updatedAt.toISOString(), "This column changed since it was read. Check the database schema.");
  check(!limit||property.type!=="RELATION","Editing relations requires workspace access.");
  const value = encodeCell(property, input);
  const valid = validateCell(property, value);
  check(valid.ok, "This value does not match the property's validation rules.");
  if (property.type === "RELATION") await linkRows(j, row, property, value);
  if (primaryColumn(properties)?.id === property.id && property.type === "TEXT") {
    const version = j.run.seen.get(row.id);
    check(!version || version === row.updatedAt.toISOString(), "The user changed this page. Keep their newer title.");
    const title = str(asObject(value).text);
    check(title.length <= 500, "A title cannot exceed 500 characters.");
    const updated = await patchPage(j, row, { title });
    if (updated.title === row.title) await put(j, row.id, property.id, value);
    return { title, property, name: property.name, value, before: { text: row.title } };
  }
  const before = await put(j, row.id, property.id, value);
  return { title: row.title, property, name: property.name, value, before };
}

export const changeCell: Writer = async (j, args) => {
  const pageId = str(args.pageId);
  const raw = str(args.value);
  let input: unknown = raw;
  if (/^[\[{"]/.test(raw.trim()) || raw === "null") {
    try { input = JSON.parse(raw); } catch { /* Text with punctuation is still text. */ }
  }
  const { name, title, value, before, property } = await setCell(j, pageId, str(args.property), input);
  const display = (cell: unknown) => cell == null ? "" : formatCell(cell, property as QueryProperty);
  return {
    pageId, label: title + " · " + name, preview: changePreview(display(before), display(value)),
    result: { pageId, property: name, value },
  };
};
