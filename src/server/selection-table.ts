import {
  buildRelationState,
  rowValueReaders,
} from "@/components/database/row-values";
import { tableColumnLayout } from "@/components/database/table-columns";
import type { DBProperty, DBRow } from "@/components/database/database-types";
import { primaryColumn } from "@/lib/database-primary";
import {
  applyView,
  formatCell,
  parseViewConfig,
  type QueryProperty,
  type QueryRow,
} from "@/lib/database-query";
import { inViewOrder } from "@/lib/view-order";
import type { DatabaseJsonInput } from "@/lib/json-export";
import { matrixToCsv } from "@/lib/serialize";
import { displayDatabase } from "./queries/database-display";

export type ExportTable = {
  header: string[];
  rows: string[][];
  data: DatabaseJsonInput;
};

// Match the actual tab's filters, manual order, hidden columns and computed cells.
// Only export the projected records. In particular, never serialize relation data,
// templates, identity fields, hidden row properties or anonymous form authors.
export function projectTable(
  database: ReturnType<typeof displayDatabase>,
  databaseId: string,
  name: string,
  viewId: string | undefined,
  includeFiles: boolean,
): ExportTable | null {
  const { properties, rows, views, relationData } = database;
  const view = viewId ? views.find((item) => item.id === viewId) : views[0];
  if (viewId && !view) return null;
  const config = parseViewConfig(view?.config);
  const primary = primaryColumn(properties);
  const layout = tableColumnLayout(properties, config, primary?.id, true);
  const ordered = inViewOrder(properties, layout.order);
  const columns = ordered.filter(
    (p) =>
      !layout.hidden[p.id] &&
      p.id !== primary?.id &&
      (includeFiles || p.type !== "FILES"),
  );
  if (primary) columns.unshift(primary);
  const projected = applyView(
    rows as QueryRow[],
    properties as QueryProperty[],
    config,
  ).rows as DBRow[];
  const shown = config.sorts?.length
    ? projected
    : inViewOrder(
        projected,
        view?.type === "GALLERY" ? config.gallery?.order : config.itemOrder,
      );
  const reader = rowValueReaders(
    properties,
    relationData,
    buildRelationState({ databaseId, properties, rows, relationData }),
  );
  const cell = (row: DBRow, property: DBProperty) => {
    if (property.id === primary?.id) return row.title;
    const value = reader.valueFor(row, property.id);
    if (property.type === "RELATION") {
      const ids = (value as { pageIds?: string[] } | null)?.pageIds;
      const options = relationData[property.id]?.options;
      if (Array.isArray(ids) && options)
        return ids
          .map((id) => options.find((o) => o.id === id)?.title)
          .filter(Boolean)
          .join(", ");
    }
    return (
      reader.computedFor(row, property) ??
      formatCell(value, property as QueryProperty)
    );
  };
  const keys = new Set(columns.map((p) => p.id));
  return {
    header: columns.length ? columns.map((p) => p.name) : ["Name"],
    rows: shown.map((row) =>
      columns.length ? columns.map((p) => cell(row, p)) : [row.title],
    ),
    data: {
      name,
      properties: columns.map((column, position) => ({ ...column, position })),
      rows: shown.map(({ id, title, propertyValues }, position) => ({
        id,
        title,
        position,
        propertyValues: propertyValues.filter((v) => keys.has(v.propertyId)),
      })),
      views: view
        ? [
            {
              id: view.id,
              type: view.type,
              name: view.name,
              config: view.config,
              position: 0,
            },
          ]
        : [],
    },
  };
}

export function tableCsv(table: ExportTable) {
  // Spreadsheet applications may evaluate a cell even when CSV quotes it.
  const plain = (text: string) =>
    /^[\s\uFEFF]*[=+@-]/u.test(text) && !/^[+-]?\d+(?:\.\d+)?$/.test(text)
      ? "'" + text
      : text;
  return matrixToCsv(
    table.header.map(plain),
    table.rows.map((row) => row.map(plain)),
  );
}
