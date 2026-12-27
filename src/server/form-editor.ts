import type { Prisma, PropertyType } from "@prisma/client";
import { createFormDraft, storeFormSchema } from "@/lib/form-builder";
import { QUESTION_TYPES, type QuestionEdit } from "@/lib/form-questions";
import { normalizeViewConfig } from "@/lib/database-query";
import { statusOptions } from "@/lib/property-catalog";
import { primaryColumn } from "@/lib/database-primary";
import { isChoiceQuestion, type FormField } from "@/lib/form-view";

function freshConfig(type: PropertyType): Prisma.InputJsonValue {
  if (type === "STATUS") return { options: statusOptions() };
  if (type === "SELECT" || type === "MULTI_SELECT") return { options: [] };
  if (type === "NUMBER") return { format: "number" };
  return {};
}

// The action authorizes the database and checks the schema lock first.
// Re-resolve all ids in that database inside the same transaction as the view.
export async function editQuestion(
  tx: Prisma.TransactionClient, databasePageId: string, viewId: string, edit: QuestionEdit,
) {
  const view = await tx.databaseView.findFirst({ where: { id: viewId, databasePageId, type: "FORM" } });
  if (!view) return { error: "Form not found." } as const;
  const properties = await tx.property.findMany({ where: { databasePageId }, orderBy: { position: "asc" } });
  const config = normalizeViewConfig(view.config);
  const form = createFormDraft(properties, config.form, { id: view.id, databaseId: databasePageId, title: view.name });
  const property = edit.kind !== "add" ? properties.find(p => p.id === edit.propertyId) : undefined;
  const source = form.fields.find(f => f.propertyId === property?.id && !f.hidden);
  const index = source ? form.fields.indexOf(source) : form.fields.length - 1;
  let id = property?.id;
  if (edit.kind === "add" || edit.kind === "duplicate") {
    const type = edit.kind === "add" ? edit.type : property?.type;
    if (!type || !QUESTION_TYPES.includes(type) || (edit.kind === "duplicate" && !source)) {
      return { error: "Choose a question type." } as const;
    }
    const requested = edit.kind === "add" ? edit.name : (source?.label || property?.name || "Question") + " copy";
    if (typeof requested !== "string" || !requested.trim()) return { error: "Name the question." } as const;
    const base = requested.trim().slice(0, 80);
    const names = new Set(properties.map(p => p.name.toLowerCase()));
    let name = base;
    for (let suffix = 1; names.has(name.toLowerCase()); suffix++) {
      const number = " " + suffix;
      name = base.slice(0, 80 - number.length) + number;
    }
    const duplicate = { ...((property?.config ?? {}) as Record<string, unknown>) };
    delete duplicate.primary;
    const column = await tx.property.create({
      data: { databasePageId, type, name, config: property ? duplicate as Prisma.InputJsonValue : freshConfig(type),
        position: (properties.at(-1)?.position ?? 0) + 1000 },
    });
    id = column.id;
    const field: FormField = { ...source, label: name, type, propertyId: id, syncName: true, config: column.config as Record<string, unknown> };
    delete field.primary;
    form.fields.splice(index + 1, 0, field);
  } else {
    if (!source || !property || !id || !QUESTION_TYPES.includes(property.type)) {
      return { error: "Question not found." } as const;
    }
    if (edit.kind === "rename") {
      if (typeof edit.label !== "string" || !edit.label.trim()) return { error: "Name the question." } as const;
      const name = edit.label.trim().slice(0, 80);
      await tx.property.update({ where: { id }, data: { name } });
      Object.assign(source, { label: name, syncName: true });
    } else if (edit.kind === "retype" && QUESTION_TYPES.includes(edit.type)) {
      if (property.id === primaryColumn(properties)?.id || form.fields.some(f => f.showIf?.propertyId === id)) {
        return { error: "Keep the type of the title or a question used by a condition." } as const;
      }
      if (await tx.propertyValue.count({ where: { propertyId: id } })) {
        return { error: "This property already has answers. Add a new question to keep those values." } as const;
      }
      const keepOptions = isChoiceQuestion(edit.type) && isChoiceQuestion(property.type) &&
        property.config && typeof property.config === "object" && "options" in property.config;
      const settings = keepOptions ? { options: (property.config as Prisma.JsonObject).options ?? [] } : freshConfig(edit.type);
      await tx.property.update({ where: { id }, data: { type: edit.type, config: settings } });
      form.fields[index] = { propertyId: id, type: edit.type, label: source.label, required: source.required,
        showIf: source.showIf, help: source.help, syncName: source.syncName };
    } else {
      return { error: "Choose a question type." } as const;
    }
  }
  const next = storeFormSchema(form);
  await tx.databaseView.update({
    where: { id: viewId }, data: { config: { ...config, form: next } as Prisma.InputJsonValue },
  });
  return { ok: true, id, form: next } as const;
}

