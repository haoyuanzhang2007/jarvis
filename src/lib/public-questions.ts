import {
  buildFormSchema, isPublicFormType, parseFormSchema, type FormField, type FormSchema,
} from "./form-view";
import { isUploadedPicture } from "./page-visuals";
import { decodeCover } from "./page-cover";

type Column = {id: string; name: string; type: string; config: unknown};

// Project on the server, before serialising props for an anonymous browser.
// Dropping questions only in JSX would still ship the complete property list,
// hidden defaults and private picker configuration in the RSC payload.
export function publicQuestions(properties: readonly Column[], raw: unknown, title = "Form") {
  const schema = parseFormSchema(raw);
  const source = schema.fields.length > 0 ? schema.fields : buildFormSchema(properties, raw);
  const byId = new Map(properties.map(p => [p.id, p]));
  const projection: Column[] = [];
  const fields: FormField[] = [];
  const included = new Set<string>();
  for (const field of source) {
    if (!schema.accepting || field.hidden || (field.showIf && !included.has(field.showIf.propertyId))) continue;
    const p = byId.get(field.propertyId);
    if (!p || !isPublicFormType(p.type) || included.has(p.id)) continue;
    const config: Record<string, unknown> = {};
    const original = p.config as Record<string, unknown> | null;
    for (const key of ["min", "max", "minLength", "maxLength", "pattern", "format", "currency"]) {
      const value = original?.[key];
      if (typeof value === "number" || typeof value === "string") config[key] = value;
    }
    if (Array.isArray(original?.options) && ["STATUS", "SELECT", "MULTI_SELECT"].includes(p.type)) {
      config.options = original.options.flatMap(item =>
        typeof item?.id === "string" && typeof item?.name === "string" ?
          [{ id: item.id, name: item.name, color: typeof item.color === "string" ? item.color : "gray" }] : []);
    }
    const name = field.syncName ? p.name : field.label;
    fields.push({ ...field, label: name, type: p.type, config });
    projection.push({ id: p.id, type: p.type, name, config });
    included.add(p.id);
  }
  const safe: FormSchema = { ...schema, databaseId: "", id: "", title: schema.title || title, fields };
  // Workspace uploads require a session. Never pass their private paths to a public respondent.
  if (safe.icon && isUploadedPicture(safe.icon)) delete safe.icon;
  const cover = decodeCover(safe.cover ?? null)?.value;
  if (cover?.type === "image" && cover.url && isUploadedPicture(cover.url)) delete safe.cover;
  return { properties: projection, config: safe };
}

