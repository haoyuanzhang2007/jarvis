import type { PropertyType } from "@prisma/client";
import { isChoiceQuestion, type FormField, type FormSchema } from "./form-view";

export const QUESTION_TYPES: readonly PropertyType[] = [
  "TEXT","SELECT","MULTI_SELECT","NUMBER","CHECKBOX","DATE","EMAIL","PHONE","URL","PEOPLE","FILES","STATUS","PLACE",
];

export type QuestionEdit =
  | { kind: "add"; name: string; type: PropertyType }
  | { kind: "duplicate"; propertyId: string }
  | { kind: "retype"; propertyId: string; type: PropertyType }
  | { kind: "rename"; propertyId: string; label: string };

// Do not make an answer unconditionally visible as a side-effect of dragging
// its trigger below it. Moving both questions together stays valid.
export function orderedConditions(fields: readonly FormField[]) {
  const earlier = new Set<string>();
  for (const field of fields) {
    if (field.hidden) continue;
    if (field.showIf && !earlier.has(field.showIf.propertyId)) return false;
    if (isChoiceQuestion(field.type)) earlier.add(field.propertyId);
  }
  return true;
}

export function placeQuestion(schema: FormSchema, from: string, to: string) {
  const fields = schema.fields.filter(f => !f.hidden);
  const current = fields.findIndex(f => f.propertyId === from);
  const target = fields.findIndex(f => f.propertyId === to);
  if (current === -1 || target === -1 || current === target) return schema;
  const [moving] = fields.splice(current, 1);
  fields.splice(target, 0, moving);
  if (!orderedConditions(fields)) return null;
  return { ...schema, fields: [...fields, ...schema.fields.filter(f => f.hidden)] };
}

/** Remove from this form only. Follow-ups no longer have a trigger, so hide
 * their entire subtree and keep the questions available for reuse. */
export function removeQuestion(schema: FormSchema, propertyId: string): FormSchema {
  const removed = new Set([propertyId]);
  const fields = schema.fields.map(field => {
    if (!removed.has(field.propertyId) && !(field.showIf && removed.has(field.showIf.propertyId))) return field;
    removed.add(field.propertyId);
    return { ...field, hidden: true, required: false };
  });
  return { ...schema, fields };
}

export function showQuestion(schema: FormSchema, propertyId: string): FormSchema {
  const hidden = schema.fields.find(f => f.propertyId === propertyId && f.hidden);
  if (!hidden) return schema;
  const fields = schema.fields.filter(f => f.propertyId !== propertyId);
  const added = { ...hidden, hidden: false };
  if (!orderedConditions([...fields, added])) delete added.showIf;
  return { ...schema, fields: [...fields, added] };
}

