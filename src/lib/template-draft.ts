import type { PropertyType } from "@prisma/client";
import type { TemplateRecurrence } from "./recurrence";
import { batchFields } from "./bulk-cells";

/** Relation and person references in a saved row remain server-owned.
 * Composing a template cannot manufacture a link to a different workspace. */
export function allowsTemplateDefault(type: PropertyType) {
  return batchFields.includes(type) && type !== "PEOPLE" && type !== "RELATION";
}

export type TemplateDefault = { propertyId: string; value: unknown };
export type TemplateDraft = {
  id?: string;
  revision?: string;
  name: string;
  icon: string | null;
  body: string;
  values: TemplateDefault[];
  schedule?: { recurrence: TemplateRecurrence | null; hour: number; minute: number };
};

export type EditableTemplate = {
  id: string;
  name: string;
  icon: string | null;
  content?: unknown;
  config?: { revision?: string; values?: TemplateDefault[] } | null;
  isDefault?: boolean;
  recurrence?: string | null;
  nextRunAt?: string | Date | null;
  lastRunAt?: string | Date | null;
  paused?: boolean;
};
