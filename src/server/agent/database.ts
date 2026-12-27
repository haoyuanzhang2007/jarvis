import { canConfigureAutofill, validBasicPrompt, fillShape } from "@/lib/property-autofill";
import { DEFAULT_AUTOFILL_PROMPT, parseAiAutofillConfig, validateAiAutofillConfig } from "@/lib/ai-autofill";
import { randomUUID } from "node:crypto";
import type { Property, PropertyType } from "@prisma/client";
import { isCanvas, layoutOf } from "@/lib/dashboard";
import { isViewType } from "@/lib/view-config-schema";
import { formatCell, type QueryProperty } from "@/lib/database-query";
import { linesPreview } from "./preview";
import { PROPERTY_TYPES, statusOptions } from "@/lib/property-catalog";
import { normalizeRelationConfig } from "@/lib/relation-config";
import { normalizeRollupConfig, validateRollupConfig } from "@/lib/rollup-config";
import { parseFormula } from "@/lib/formula";
import type { BlockDoc } from "@/lib/blocks";
import { ensureMapField } from "@/server/map-field";
import { configureView } from "./view-config";
import { viewPreview } from "./view-preview";
import { asObject, check, editable, json, required, str, type Args } from "./common";
import { database, propertyByName, setCell } from "./cells";
import { lifecycle, newPage, patchPage } from "./pages";
import type { Journal, Writer } from "./journal";



async function configFor(j: Journal, dbId: string, type: PropertyType, raw: Args, previous?: Property) {
  const config = { ...asObject(previous?.config), ...raw };
  check(!("primary" in raw) && !("inversePropertyId" in raw), "Use the editor to change the primary or reciprocal column.");
  if ("autofill" in raw) {
    check(canConfigureAutofill({type,config}),"Use basic autofill with ordinary text, select or multi-select properties.");
    if (raw.autofill === null) delete config.autofill;
    else {
      const basic = validBasicPrompt(raw.autofill);
      check(!!basic,"Set autofill to {prompt: instructions up to 2,000 characters} or null to disable.");
      config.autofill=basic;
    }
  }
  if (type === "RELATION") {
    const relation = normalizeRelationConfig(config);
    const old = normalizeRelationConfig(previous?.config);
    if (previous && old.targetDatabaseId && relation.targetDatabaseId !== old.targetDatabaseId) {
      check(!old.inversePropertyId && !await j.tx.propertyValue.count({ where: { propertyId: previous.id } }),
        "Existing relations must be unlinked in the editor before changing their target.");
    }
    if (relation.targetDatabaseId) await database(j, relation.targetDatabaseId);
    return json(relation);
  }
  if (type === "FORMULA") {
    const expression = str(config.expression);
    check(expression.length < 8000 && (!expression || parseFormula(expression).ok), "The formula could not be parsed.");
    return json({ expression });
  }
  if (type === "ROLLUP") {
    const rollup = normalizeRollupConfig(config);
    const rel = await j.tx.property.findFirst({
      where: { id: rollup.relationPropertyId ?? "", databasePageId: dbId, type: "RELATION" },
    });
    const target = normalizeRelationConfig(rel?.config).targetDatabaseId;
    check(rel && target, "Choose a relation to roll up.");
    await database(j, target);
    const options = await j.tx.property.findMany({ where: { databasePageId: target } });
    const issues = validateRollupConfig(rollup, [rel, ...options].map(p => ({ ...p, databaseId: p.databasePageId })));
    check(!issues.length, "Choose a valid rollup target and aggregation.");
    return json({ relationPropertyId: rel.id, targetPropertyId: rollup.targetPropertyId, function: rollup.aggregateFn });
  }
  if (type === "SELECT" || type === "MULTI_SELECT" || type === "STATUS") {
    const input = config.options ?? (type === "STATUS" ? statusOptions() : []);
    check(Array.isArray(input) && input.length <= 200, "Provide a list of options.");
    const seen = new Set<string>();
    const old = asObject(previous?.config).options;
    const oldOptions = Array.isArray(old) ? old.map(asObject) : [];
    const options = input.map(v => {
      const option = asObject(v);
      const name = required(typeof v === "string" ? v : option.name, "option name", 80);
      const known = oldOptions.find(o => option.id ? o.id === option.id : o.name === name);
      const id = str(option.id) || str(known?.id) || randomUUID();
      check(/^[\w.-]{1,100}$/.test(id) && !seen.has(id), "Option ids must be unique.");
      seen.add(id);
      return { ...known, id, name, color: str(option.color) || str(known?.color) || "gray" };
    });
    check(oldOptions.every(o => seen.has(str(o.id))), "Keep existing options and their ids when adding options.");
    if(config.autofill)check(fillShape({type,config:{options}})?.options.length!==0,
      "Configure options before enabling autofill.");
    return json({ ...config, options });
  }
  if(type==="AI_AUTOFILL"){
    check(Object.keys(raw).every(k=>["prompt","temperature","maxTokens"].includes(k)),
      "An AI autofill column accepts a prompt, temperature and maxTokens. It only runs on request.");
    const settings={prompt:DEFAULT_AUTOFILL_PROMPT,...config};
    const parsed=parseAiAutofillConfig(settings);
    check(parsed.ok&&validateAiAutofillConfig(settings).length===0,"Use a nonempty prompt up to 2,000 characters and valid generation settings.");
    return json(parsed.config);
  }
  check(type !== "BUTTON", "Configure buttons in the editor.");
  const allowed = ["format", "currency", "min", "max", "minLength", "maxLength", "required", "precision", "showAs"];
  for (const [key, value] of Object.entries(raw)) {
    if(key==="autofill")continue;
    check(allowed.includes(key) && ["boolean", "number", "string"].includes(typeof value), "Unsupported property setting.");
  }
  return json(config);
}

async function propertyOp(j: Journal, id: string, args: Args) {
  const properties = await j.tx.property.findMany({ where: { databasePageId: id }, orderBy: { position: "asc" } });
  const existing = args.action === "update_property" ? propertyByName(properties, str(args.propertyId)) : undefined;
  if (existing) {
    const seen = j.run.seen.get("property/"+existing.id);
    check(!seen || seen === existing.updatedAt.toISOString(),"Property changed since it was read. Re-read the schema.");
  }
  const type = existing?.type ?? str(args.type, "TEXT").toUpperCase() as PropertyType;
  check(PROPERTY_TYPES.includes(type), "Choose a valid property type.");
  check(!existing || !args.type || str(args.type).toUpperCase() === type, "Changing the type could invalidate stored values.");
  const name = required(args.name ?? existing?.name, "property name", 80);
  check(!properties.some(p => p.id !== existing?.id && p.name.toLowerCase() === name.toLowerCase()),
    "This property name is taken. Use get_database_schema to see existing properties.");
  const config = (!existing || args.config !== undefined)
    ? await configFor(j, id, type, asObject(args.config), existing) : undefined;
  const saved = existing
    ? await j.tx.property.update({ where: { id: existing.id }, data: { name, config } })
    : await j.tx.property.create({ data: {
        databasePageId: id, name, type, config, position: (properties.at(-1)?.position ?? 0) + 1000,
      } });
  j.record("property", existing ?? null, saved);
  return { pageId: id, label: saved.name, result: { property: saved } };
}

async function viewOp(j: Journal, id: string, args: Args) {
  const views = await j.tx.databaseView.findMany({ where: { databasePageId: id }, orderBy: { position: "asc" } });
  const source = views.find(view => view.id === args.viewId);
  const add = args.action === "create_view";
  const update = args.action === "update_view";
  check(add || source, "View not found.");
  const previous=source ? layoutOf(source) : "TABLE";
  const type = str(args.viewType, add ? "TABLE" : previous).toUpperCase();
  check(isViewType(type) || isCanvas(type), "Choose a valid view type.");
  const storage = isCanvas(type) ? "TABLE" : type;
  const name = required(args.name ?? (add ? type : update ? source?.name : source?.name + " (copy)"), "view name", 100);
  if (!add && source) {
    const seen = j.run.seen.get("databaseView/" + source.id);
    check(!seen || seen === source.updatedAt.toISOString(),"View changed. Read the current database schema before editing it again.");
    if (update && type!==previous && source.type==="FORM") {
      check(!await j.tx.shareLink.count({where:{viewId:source.id}}),"A shared form cannot change type.");
    }
  }
  const properties = await j.tx.property.findMany({ where: { databasePageId: id }, orderBy: { position:"asc" } });
  if (type === "MAP") {
    const { field, created } = await ensureMapField(j.tx, id, undefined, properties);
    if (created) {
      properties.push(field);
      j.record("property", null, field);
    }
  }
  const config = configureView({ id:update && source ? source.id : "", databaseId:id, type, name, properties },
    add ? undefined : source?.config, args.viewConfig ?? args.config);
  if(config.canvas?.kind==="DASHBOARD" && (asObject(args.viewConfig ?? args.config).canvas || type!==previous)){
    for(const row of config.canvas.rows)for(const widget of row.items)if(widget.viewId){
      const other=views.find(v=>v.id===widget.viewId);
      check(other && (!update || other.id!==source?.id) && layoutOf(other)===widget.kind,
        "Widgets can only link to a matching source view in this database.");
    }
  }
  const saved = update && source
    ? await j.tx.databaseView.update({ where: { id: source.id }, data: { name, type:storage, config: json(config) } })
    : await j.tx.databaseView.create({
        data: { databasePageId: id, name, type:storage, config: json(config), position: (views.at(-1)?.position ?? 0) + 1000 },
      });
  j.record("databaseView", update && source ? source : null, saved);
  return { pageId: id, viewId: saved.id, label: saved.name, result: { view: {...saved,type} },
    preview: viewPreview(update ? source : undefined, saved, properties, j.run.view?.locale) };
}

async function reorder(j: Journal, id: string, kind: "rows" | "properties", order: unknown) {
  check(Array.isArray(order) && order.length <= 200 && order.every(v => typeof v === "string") && new Set(order).size === order.length);
  const { tx, record } = j;
  if (kind === "rows") {
    const rows = await tx.page.findMany({ where: { parentId: id, workspaceId: j.run.workspaceId, deletedAt: null }, take: 201 });
    check(rows.length === order.length, "Supply all row ids.");
    for (const row of rows) {
      const at = order.indexOf(row.id);
      check(at >= 0 && !row.locked, "The database has changed. Check rows and locks.");
      await patchPage(j, row, { position: (at + 1) * 1000 });
    }
  } else {
    const properties = await tx.property.findMany({ where: { databasePageId: id } });
    check(properties.length === order.length, "Supply all property ids.");
    for (const p of properties) {
      const at = order.indexOf(p.id);
      check(at >= 0, "The database has changed. Check properties.");
      record("property", p, await tx.property.update({ where: { id: p.id }, data: { position: (at + 1) * 1000 } }));
    }
  }
  return { pageId: id, label: kind === "rows" ? "Rows" : "Properties", result: { ordered: order.length } };
}

export const manageDatabase: Writer = async (j, args) => {
  const op = str(args.action);
  if (op === "create") {
    const page = await newPage(j, required(args.title, "database title", 500), str(args.parentId) || null, { database: true });
    const properties = await j.tx.property.findMany({ where: { databasePageId: page.id } });
    const views = await j.tx.databaseView.findMany({ where: { databasePageId: page.id } });
    return { pageId: page.id, label: page.title, result: { id: page.id, title: page.title, properties, views } };
  }
  const db = await database(j, str(args.databaseId), !["create_row", "batch_values", "delete_row", "reorder_rows"].includes(op));
  const id = db.id;
  switch (op) {
    case "create_row": {
      const row = await newPage(j, str(args.title).trim() || "Untitled", id);
      const values = Object.entries(asObject(args.properties));
      check(values.length <= 80);
      for (const [key, value] of values) await setCell(j, row.id, key, value, id);
      return { pageId: row.id, label: row.title, result: { rowId: row.id, title: row.title, databaseId: id } };
    }
    case "delete_row": {
      const row = await editable(j.tx, j.run, str(args.rowId));
      check(row.parentId === id, "Row not found.");
      return lifecycle(j, { action: "archive", pageId: row.id });
    }
    case "batch_values": {
      check(Array.isArray(args.updates) && args.updates.length && args.updates.length <= 100, "Edit 1 to 100 cells per batch.");
      const before: string[] = [], after: string[] = [];
      for (const raw of args.updates) {
        const u = asObject(raw);
        check("value" in u);
        const cell = await setCell(j, str(u.rowId), str(u.propertyId), u.value, id);
        const display = (value: unknown) => (value == null ? "" : formatCell(value, cell.property as QueryProperty)) || "—";
        const label = (cell.title || "Untitled") + " · " + cell.name + " · ";
        if (display(cell.before) === display(cell.value)) continue;
        before.push(label + display(cell.before));
        after.push(label + display(cell.value));
      }
      return { pageId: id, viewId: j.run.view?.databaseId === id ? j.run.view.viewId : undefined,
        label: db.title, preview: linesPreview(before.join("\n"), after.join("\n")),
        result: { updated: args.updates.length } };
    }
    case "add_property":
    case "update_property": return propertyOp(j, id, args);
    case "create_view":
    case "update_view":
    case "duplicate_view": return viewOp(j, id, args);
    case "reorder_properties": return reorder(j, id, "properties", args.order);
    case "reorder_rows": return reorder(j, id, "rows", args.order);
    default: check(false, "Use the editor to permanently remove a property.");
  }
};

export const manageTemplate: Writer = async (j, args) => {
  const { tx, run, record } = j;
  const db = await database(j, str(args.databaseId), args.action === "save_row");
  if (args.action === "save_row") {
    const row = await editable(tx, run, str(args.rowId));
    check(row.parentId === db.id, "Row not found.");
    const values = await tx.propertyValue.findMany({
      where: { pageId: row.id, property: { databasePageId: db.id } }, select: { propertyId: true, value: true },
    });
    const template = await tx.template.create({
      data: { name: required(args.name, "template name", 80), databasePageId: db.id, createdById: run.userId,
        content: json(row.content ?? { type: "doc", content: [] }), icon: row.icon, config: json({ values }) },
    });
    record("template", null, template);
    return { pageId: db.id, label: template.name, result: { templateId: template.id } };
  }
  check(args.action === "create_row");
  const template = await tx.template.findFirst({ where: { databasePageId: db.id, id: str(args.templateId) } });
  check(template, "Template not found.");
  const row = await newPage(j, str(args.name) || template.name, db.id, {
    document: template.content as BlockDoc | undefined, icon: template.icon,
  });
  const values = asObject(template.config).values;
  if (Array.isArray(values)) {
    for (const entry of values) {
      const cell = asObject(entry);
      const property = await tx.property.findFirst({ where: { id: str(cell.propertyId), databasePageId: db.id } });
      if (!property || asObject(property.config).primary) continue;
      await setCell(j, row.id, property.id, cell.value, db.id);
    }
  }
  return { pageId: row.id, label: row.title, result: { rowId: row.id } };
};
