import type { AutofillPlan } from "./autofill-batch";
import { canonicalJson } from "./page-snapshots";

export type Triggers = { create: boolean; update: boolean; emptyOnly: boolean };
export type LocalRule = Triggers & {
  databaseId: string;
  propertyId: string;
  binding: string;
};
export type LocalRowEdit = {
  rowId: string;
  databaseId?: string;
  propertyId?: string;
  created?: boolean;
};
export type PendingEdit = {
  rowId: string;
  databaseId?: string;
  created: boolean;
  fields: Set<string>;
};

export const IDLE_FILL_DELAY = 3200;
export const LOCAL_ROW_EDIT = "latent:local-row-saved";
export const RULES_UPDATED = "latent:autofill-policy-changed";
export function savedRow(detail: LocalRowEdit) {
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent(LOCAL_ROW_EDIT, { detail }));
}

/** The prompt is kept in the database. Only a fingerprint and this account's
 * explicit choices live on the device. Schema edits require a fresh opt-in. */
export async function bindingOf(
  plan: Pick<AutofillPlan, "sourceType" | "config" | "shape" | "name">,
) {
  const { sourceType, config, shape, name } = plan;
  const bytes = new TextEncoder().encode(
    canonicalJson({ sourceType, config, shape, name }),
  );
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
}
export const manualOnly: Triggers = {
  create: false,
  update: false,
  emptyOnly: true,
};
export function parseRules(input: string | null): LocalRule[] {
  try {
    const list: unknown = JSON.parse(input ?? "[]");
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    return list.filter((r) => {
      if (
        !r ||
        typeof r.databaseId !== "string" ||
        typeof r.propertyId !== "string" ||
        !r.propertyId ||
        !r.databaseId ||
        typeof r.binding !== "string" ||
        !/^[a-f0-9]{64}$/.test(r.binding) ||
        typeof r.create !== "boolean" ||
        typeof r.update !== "boolean" ||
        typeof r.emptyOnly !== "boolean" ||
        (!r.create && !r.update) ||
        seen.has(r.propertyId)
      )
        return false;
      seen.add(r.propertyId);
      return true;
    });
  } catch {
    return [];
  }
}
export function readRules(scope: string) {
  try {
    return parseRules(localStorage.getItem(scope));
  } catch {
    return [];
  }
}
export function writeRule(scope: string, id: string, rule?: LocalRule) {
  const list = readRules(scope).filter((item) => item.propertyId !== id);
  if (rule) list.push(rule);
  if (list.length) localStorage.setItem(scope, JSON.stringify(list));
  else localStorage.removeItem(scope);
  window.dispatchEvent(new Event(RULES_UPDATED));
}

export function mergeLocalEdit(
  prev: PendingEdit | undefined,
  next: LocalRowEdit,
): PendingEdit {
  const fields = new Set(prev?.fields);
  if (next.propertyId) fields.add(next.propertyId);
  return {
    rowId: next.rowId,
    databaseId: next.databaseId ?? prev?.databaseId,
    created: !!(next.created || prev?.created),
    fields,
  };
}
export function applicableRules(rules: LocalRule[], edit: PendingEdit) {
  return rules.filter(
    (rule) =>
      (!edit.databaseId || edit.databaseId === rule.databaseId) &&
      (edit.created ? rule.create : rule.update) &&
      !edit.fields.has(rule.propertyId),
  );
}
