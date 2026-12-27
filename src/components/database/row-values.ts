import type { DBProperty, DBRow } from "./database-types";
import type { RelationData } from "@/server/queries";
import { formatCell, type QueryProperty } from "@/lib/database-query";
import { stableTime } from "@/lib/time";
import { normalizeRelationConfig } from "@/lib/relation-config";
import { evaluateFormula } from "@/lib/formula";
import { aggregate, type RollupFunction } from "@/lib/rollup";
import {
  computeRollup as computeRelationRollup,
  createRelationPair,
  createRelationState,
  setRollupConfig,
  symmetricPairs,
  type RelationState,
  type RollupFn as RelationRollupFn,
} from "@/lib/relation-pairs";
import { normalizeRollupConfig } from "@/lib/rollup-config";

/** Relation rows keyed by the property that links them, as the engine reads them. */
export type RelationPairIndex = Record<
  string,
  { pairId: string; inversePropertyId: string | null; targetDatabaseId: string }
>;

/** The relation world built from a single database's rows. */
export type BuiltRelationState = { state: RelationState; pairs: RelationPairIndex };

const pageIdsOf = (value: unknown): string[] => {
  const ids = (value as { pageIds?: unknown } | null | undefined)?.pageIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
};

/** Project a stored property value onto the primitive the rollup aggregates. */
function projectRelationValue(raw: unknown, type: string): unknown {
  const value = (raw ?? {}) as Record<string, unknown>;
  if (type === "NUMBER") return typeof value.number === "number" ? value.number : null;
  if (type === "CHECKBOX") return typeof value.checked === "boolean" ? value.checked : false;
  if (type === "DATE") return typeof value.start === "string" ? value.start : null;
  if (type === "RELATION") return null; // link ids are read from the raw value
  return (
    formatCell(raw, {
      id: "",
      name: "",
      type,
      config: null,
    } as unknown as QueryProperty) || null
  );
}

/**
 * Build a `@/lib/relation-pairs` state from the view's own rows and the related
 * rows the query already resolved (`relationData`). RELATION properties become
 * cross-referencing pairs. The pair's inverse is the configured
 * `config.inversePropertyId` when that property still exists on the target;
 * otherwise a synthetic id keeps the pair well-formed without ever being
 * persisted. Both stored sides are projected so `symmetricPairs` sees real
 * reciprocal edges.
 */
export function buildRelationState(input: {
  databaseId: string;
  properties: readonly DBProperty[];
  rows: readonly DBRow[];
  relationData: Record<string, RelationData>;
}): BuiltRelationState {
  const relationProperties = input.properties.filter((property) => {
    if (property.type !== "RELATION") return false;
    return normalizeRelationConfig(property.config).targetDatabaseId !== null;
  });

  const valueOf = (row: DBRow, propertyId: string): unknown =>
    row.propertyValues.find((entry) => entry.propertyId === propertyId)?.value;

  const rows: { id: string; databaseId: string; values: Record<string, unknown> }[] = [];
  for (const row of input.rows) {
    const values: Record<string, unknown> = {};
    for (const property of input.properties) {
      values[property.id] = projectRelationValue(valueOf(row, property.id), property.type);
    }
    rows.push({ id: row.id, databaseId: input.databaseId, values });
  }

  const pairs: RelationPairIndex = {};
  const definitions = [];
  const links: Record<string, Record<string, string[]>> = {};
  const seenTargets = new Set<string>();

  for (const property of relationProperties) {
    const config = normalizeRelationConfig(property.config);
    const targetDatabaseId = config.targetDatabaseId;
    if (!targetDatabaseId) continue;
    const target = input.relationData[property.id];
    const configuredInverse = config.inversePropertyId;
    const inversePropertyId =
      configuredInverse &&
      target?.properties.some(
        (candidate) =>
          candidate.id === configuredInverse && candidate.type === "RELATION",
      )
        ? configuredInverse
        : null;
    const definition = createRelationPair({
      a: { databaseId: input.databaseId, propertyId: property.id },
      b: {
        databaseId: targetDatabaseId,
        propertyId: inversePropertyId ?? `${property.id}::inverse`,
      },
      cardinality: config.multi ? "many" : "one",
    });
    definitions.push(definition);
    pairs[property.id] = {
      pairId: definition.id,
      inversePropertyId,
      targetDatabaseId,
    };

    if (target) {
      const types = new Map(target.properties.map((entry) => [entry.id, entry.type]));
      for (const [targetRowId, rawById] of Object.entries(target.valuesByRow)) {
        if (!seenTargets.has(`${targetDatabaseId}\u0000${targetRowId}`)) {
          seenTargets.add(`${targetDatabaseId}\u0000${targetRowId}`);
          const values: Record<string, unknown> = {};
          for (const [propertyId, raw] of Object.entries(rawById)) {
            values[propertyId] = projectRelationValue(raw, types.get(propertyId) ?? "TEXT");
          }
          rows.push({ id: targetRowId, databaseId: targetDatabaseId, values });
        }
        if (inversePropertyId) {
          const stored = pageIdsOf(rawById[inversePropertyId]);
          if (stored.length > 0) {
            links[inversePropertyId] = {
              ...(links[inversePropertyId] ?? {}),
              [targetRowId]: stored,
            };
          }
        }
      }
    }
  }

  for (const property of relationProperties) {
    const byRow: Record<string, string[]> = {};
    for (const row of input.rows) {
      const ids = pageIdsOf(valueOf(row, property.id));
      if (ids.length > 0) byRow[row.id] = ids;
    }
    if (Object.keys(byRow).length > 0) links[property.id] = byRow;
  }

  return {
    state: createRelationState({ pairs: definitions, rows, links }),
    pairs,
  };
}

/**
 * The rollup functions `@/lib/relation-pairs` supports natively and that share
 * an exact result with the persisted `@/lib/rollup` vocabulary — so routing the
 * cell through `computeRollup` never changes what a saved rollup displays. Any
 * other function returns `null` and the caller keeps the existing aggregator.
 */
const PAIR_ROLLUP_FNS: Readonly<Partial<Record<RollupFunction, RelationRollupFn>>> = {
  sum: "sum",
  avg: "average",
  min: "min",
  max: "max",
  median: "median",
  unique: "unique",
  checked: "checked",
  show_original: "join",
};

/**
 * Compute a rollup cell through `@/lib/relation-pairs` `computeRollup`, after
 * normalising the persisted config through `@/lib/rollup-config`. Returns the
 * formatted cell text, or `null` when the function is outside the mapped subset
 * (the caller then falls back to the legacy aggregator).
 */
export function rollupCellFromPairs(
  state: RelationState,
  rowId: string,
  storedConfig: unknown,
): string | null {
  const normalized = normalizeRollupConfig(storedConfig);
  const fn = PAIR_ROLLUP_FNS[normalized.aggregateFn];
  if (!fn || normalized.relationPropertyId === "" || normalized.targetPropertyId === "") {
    return null;
  }
  const result = computeRelationRollup(
    state,
    rowId,
    setRollupConfig({
      relationPropertyId: normalized.relationPropertyId,
      targetPropertyId: normalized.targetPropertyId,
      fn,
      separator:
        typeof (storedConfig as { separator?: unknown } | null)?.separator === "string"
          ? (storedConfig as { separator: string }).separator
          : ", ",
    }),
  );
  if (result.value === null) return "—";
  if (typeof result.value === "number") {
    return Number.isInteger(result.value) ? String(result.value) : result.value.toFixed(2);
  }
  return String(result.value);
}

/** A related row's reciprocal-edge count for `rowId` across every relation. */
export function mutualRelationCount(state: RelationState, pairId: string, rowId: string): number {
  return symmetricPairs(state, pairId).filter((edge) => edge.aRowId === rowId).length;
}

/** Share the exact same property values across tables, previews and full pages. */
export function rowValueReaders(
  properties: DBProperty[],
  relationData: Record<string, RelationData>,
  relationState: BuiltRelationState,
) {
  const valueFor = (row: DBRow, propertyId: string): unknown =>
    row.propertyValues.find((v) => v.propertyId === propertyId)?.value;

  const computeFormula = (row: DBRow, property: DBProperty): string => {
    const config = (property.config ?? {}) as { expression?: string };
    const expression = config.expression ?? "";
    if (!expression.trim()) return "—";
    const scope: Record<string, number | string | boolean> = {};
    for (const candidate of properties) {
      const value = valueFor(row, candidate.id) as Record<string, unknown> | null | undefined;
      if (candidate.type === "NUMBER") scope[candidate.name] = Number(value?.number ?? 0);
      else if (candidate.type === "CHECKBOX") scope[candidate.name] = Boolean(value?.checked);
      else scope[candidate.name] = formatCell(value, candidate as unknown as QueryProperty);
    }
    const result = evaluateFormula(expression, scope);
    return result.ok
      ? String(result.value)
      : result.error.startsWith("#")
        ? result.error
        : `#${result.error}`;
  };

  /**
   * Aggregate related rows' values for a rollup property. Routed through
   * `@/lib/relation-pairs` `computeRollup` (its config normalised by
   * `@/lib/rollup-config`) for the functions it computes exactly as the legacy
   * aggregator did; every other function keeps the existing `@/lib/rollup` path.
   */
  const computeRollup = (row: DBRow, property: DBProperty): string => {
    const viaPairs = rollupCellFromPairs(relationState.state, row.id, property.config);
    if (viaPairs !== null) return viaPairs;

    const config = (property.config ?? {}) as {
      relationPropertyId?: string;
      targetPropertyId?: string;
      function?: RollupFunction;
      separator?: string;
    };
    const relationPropertyId = config.relationPropertyId ?? "";
    const targetPropertyId = config.targetPropertyId ?? "";
    const fn = config.function ?? "count";
    const data = relationData[relationPropertyId];
    if (!data || !targetPropertyId) return "—";

    const relationValue = valueFor(row, relationPropertyId) as
      | { pageIds?: string[] }
      | undefined;
    const ids = relationValue?.pageIds ?? [];
    const targetType =
      data.properties.find((p) => p.id === targetPropertyId)?.type ?? "TEXT";
    const targetProperty = {
      id: targetPropertyId,
      name: "",
      type: targetType,
      config: null,
    } as unknown as QueryProperty;

    const values = ids.map((id) => {
      const raw = data.valuesByRow[id]?.[targetPropertyId];
      const value = (raw ?? {}) as Record<string, unknown>;
      if (targetType === "NUMBER") {
        return typeof value.number === "number" ? value.number : null;
      }
      if (targetType === "CHECKBOX") return Boolean(value.checked);
      if (targetType === "DATE") {
        return typeof value.start === "string" ? value.start : null;
      }
      return formatCell(raw, targetProperty) || null;
    });
    return aggregate(values, fn, {
      separator: typeof config.separator === "string" ? config.separator : ", ",
    });
  };

  /** Computed value for FORMULA, ROLLUP and system properties. */
  const computedFor = (row: DBRow, property: DBProperty): string | undefined => {
    switch (property.type) {
      case "FORMULA":
        return computeFormula(row, property);
      case "ROLLUP":
        return computeRollup(row, property);
      case "CREATED_TIME":
        return row.createdAt ? stableTime(row.createdAt) : "-";
      case "LAST_EDITED_TIME":
        return row.updatedAt ? stableTime(row.updatedAt) : "-";
      case "CREATED_BY":
        return row.createdByName ?? "—";
      case "LAST_EDITED_BY":
        // Falls back to the creator until a recorded edit says otherwise.
        return row.lastEditedByName ?? row.createdByName ?? "—";
      case "UNIQUE_ID":
        return row.id.slice(-8).toUpperCase();
      default:
        return undefined;
    }
  };

  return { valueFor, computedFor };
}
