import {
  normalizeAiAutofillConfig,
  type AiAutofillConfig,
} from "./ai-autofill";
import { fieldAutofill, fillShape, type FillShape } from "./property-autofill";
import { canonicalJson } from "./page-snapshots";
import type { CellDelta } from "./bulk-cells";

type Row = {
  id: string;
  title: string;
  locked?: boolean;
  propertyValues: { propertyId: string; value: unknown }[];
};
export type CellToFill = { rowId: string; before: unknown };
export type FillExpectation = {
  databaseId: string;
  config: AiAutofillConfig;
  shape?: FillShape;
  sourceType?: string;
  automatic?: boolean;
  targetId: string;
  primary: boolean;
  before: unknown;
};
export type AutofillPlan = {
  cells: CellToFill[];
  sourceId: string;
  targetId: string;
  primary: boolean;
  config: AiAutofillConfig;
  shape?: FillShape;
  sourceType?: string;
  automatic?: boolean;
  name: string;
};

export function emptyAutofillValue(value: unknown) {
  if (value == null) return true;
  if (typeof value !== "object") return false;
  if ("text" in value)
    return typeof value.text === "string" && !value.text.trim();
  if ("optionId" in value) return !value.optionId;
  if ("optionIds" in value)
    return Array.isArray(value.optionIds) && value.optionIds.length === 0;
  return false;
}

/** Filtered groups can repeat a page. Snapshot each editable row once, in
 * display order, so view re-sorting during the run never changes the targets. */
export function autofillOptions(
  rows: readonly Row[],
  selected: ReadonlySet<string>,
  property: { id: string; name: string; config: unknown; type?: string },
  primaryId?: string,
) {
  const field = {
    type: property.type ?? "AI_AUTOFILL",
    config: property.config,
  };
  const config = normalizeAiAutofillConfig(fieldAutofill(field));
  const shape = fillShape(field);
  const targetId = config.targetPropertyId ?? property.id;
  const primary = targetId === primaryId;
  const seen = new Set<string>();
  const all: CellToFill[] = [];
  for (const row of rows) {
    if (row.locked || seen.has(row.id)) continue;
    seen.add(row.id);
    all.push({
      rowId: row.id,
      before: primary
        ? { text: row.title }
        : (row.propertyValues.find((v) => v.propertyId === targetId)?.value ??
          null),
    });
  }
  const plan = (cells: CellToFill[]): AutofillPlan => ({
    sourceId: property.id,
    sourceType: field.type,
    shape,
    name: property.name,
    config,
    targetId,
    primary,
    cells,
  });
  return {
    selected: plan(all.filter((cell) => selected.has(cell.rowId))),
    empty: plan(all.filter((cell) => emptyAutofillValue(cell.before))),
    view: plan(all),
  };
}

export function matchesExpectation(
  expected: FillExpectation,
  dbId: string,
  settings: AiAutofillConfig,
  targetId: string,
  row: Row,
  sourceType?: string,
  shape?: FillShape,
) {
  if (
    expected.databaseId !== dbId ||
    expected.targetId !== targetId ||
    (expected.sourceType !== undefined && expected.sourceType !== sourceType) ||
    canonicalJson(expected.shape ?? null) !== canonicalJson(shape ?? null) ||
    canonicalJson(expected.config) !== canonicalJson(settings)
  )
    return false;
  const current = expected.primary
    ? { text: row.title }
    : (row.propertyValues.find((v) => v.propertyId === targetId)?.value ??
      null);
  return canonicalJson(expected.before) === canonicalJson(current);
}

/** Each command must fit the 1 MiB server-action limit, including the
 * original text on undo. Large results split at row boundaries only. */
export function historyGroups(changes: CellDelta[]) {
  const groups: CellDelta[][] = [];
  let size = 0;
  const encoder = new TextEncoder();
  for (const change of changes) {
    const bytes = encoder.encode(JSON.stringify(change)).length + 1;
    if (
      !groups.length ||
      size + bytes > 850000 ||
      groups[groups.length - 1].length >= 1000
    ) {
      size = 0;
      groups.push([]);
    }
    groups[groups.length - 1].push(change);
    size += bytes;
  }
  return groups;
}
