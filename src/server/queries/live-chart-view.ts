import { normalizeViewConfig, type ViewConfig } from "@/lib/database-query";

type SavedView = { id: string; type: string; config: unknown; updatedAt: Date };
export const liveViewSelect = {
  id: true,
  type: true,
  config: true,
  updatedAt: true,
} as const;
type ViewPlan = {
  config: ViewConfig;
  fields: Set<string>;
  revision: string;
  formId?: string;
};

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// The table editor tolerates stale conditions. A report cannot silently
// grow to include the whole database. Check that the *active* expression
// survived normalization, including every leaf of every nested group.
function filtersMatch(
  raw: unknown,
  parsed: unknown,
  ids: Set<string>,
): boolean {
  if (Array.isArray(raw))
    return (
      Array.isArray(parsed) &&
      raw.length === parsed.length &&
      raw.every((item, i) => filtersMatch(item, parsed[i], ids))
    );
  if (!parsed) return false;
  const source = record(raw),
    target = record(parsed);
  for (const key of ["children", "and", "or"]) {
    if (Array.isArray(target[key]))
      return filtersMatch(source[key], target[key], ids);
  }
  if (
    typeof target.propertyId !== "string" ||
    source.propertyId !== target.propertyId
  )
    return false;
  if (source.value != null && source.value !== target.value) return false;
  ids.add(target.propertyId);
  return true;
}

/** Only saved membership is used. A transient selection, an active search
 * or the first visible page of a table is never a live data source. */
export function planLiveView(
  view: SavedView,
  supported: readonly { id: string }[],
): ViewPlan | null {
  const revision = view.id + ":" + view.updatedAt.toISOString();
  const fields = new Set<string>();
  if (view.type === "FORM")
    return { revision, fields, config: {}, formId: view.id };
  const input = record(view.config);
  const config = normalizeViewConfig(input);
  if (input.filterBuilder != null) {
    if (!filtersMatch(input.filterBuilder, config.filterBuilder, fields))
      return null;
  } else if (
    input.filterTree != null &&
    !(Array.isArray(input.filterTree) && !input.filterTree.length)
  ) {
    if (!filtersMatch(input.filterTree, config.filterTree, fields)) return null;
  } else if (
    input.filters != null &&
    !filtersMatch(input.filters, config.filters, fields)
  )
    return null;
  if (input.breakdown != null && !config.breakdown) return null;
  for (const test of config.breakdown?.tests ?? []) fields.add(test.field);
  const ids = new Set(supported.map((field) => field.id));
  for (const field of fields) if (!ids.has(field)) return null;
  // The live chart applies its own ordering and grouping after all batches.
  return {
    revision,
    fields,
    config: { ...config, sorts: [], groupByPropertyId: null },
  };
}
