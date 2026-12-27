import { DEFAULT_MIN_WIDTH, DEFAULT_MAX_WIDTH, deserializeLayout, mergeLayout, serializeLayout, type ColumnLayout } from "@/lib/column-layout";
import { formatCell, type QueryProperty, type ViewConfig } from "@/lib/database-query";
import { fitColumns, lineMeasure } from "@/lib/fit-columns";
import type { DBProperty, DBRow } from "./database-types";

export const TABLE_ACTION_WIDTH = 85;

/** Only the explicit Fit command reads the viewport and formats values.
 * Include loaded rows outside the virtual window and keep hidden widths. */
export function fitDatabaseTable(
  layout: ColumnLayout, properties: DBProperty[], rows: DBRow[], viewport: HTMLElement | null,
  labelFor?: (row: DBRow, column: DBProperty) => string | undefined,
  reserved = TABLE_ACTION_WIDTH,
): ColumnLayout {
  const columns = properties.filter(p => !layout.hidden[p.id]);
  const measure = lineMeasure(viewport?.querySelector("tbody td") ?? viewport, 14);
  const needs = columns.map(p => {
    const padding = p.config?.primary ? (rows.some(row => row.icon) ? 55 : 30)
      : ["STATUS", "SELECT", "MULTI_SELECT"].includes(p.type) ? 52 : 32;
    let width = measure(p.name) + 62;
    for (const row of rows) {
      const label = p.config?.primary ? row.title : labelFor?.(row, p)
        ?? formatCell(row.propertyValues.find(v => v.propertyId === p.id)?.value, p as QueryProperty);
      width = Math.max(width, measure(label) + padding);
      if (width >= DEFAULT_MAX_WIDTH) break;
    }
    return Math.min(width, DEFAULT_MAX_WIDTH);
  });
  // The row handles live in the scroller's padding, outside the grid.
  const style = viewport && getComputedStyle(viewport);
  const gutter = style ? (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) : 0;
  const available = (viewport?.clientWidth || 960) - gutter - reserved;
  const sizes = fitColumns(available, needs, DEFAULT_MIN_WIDTH, DEFAULT_MAX_WIDTH);
  const widths = { ...layout.widths };
  columns.forEach((column, i) => { widths[column.id] = sizes[i]; });
  return { ...layout, widths };
}

export function tableColumnLayout(properties: DBProperty[], config: ViewConfig, primaryId?: string, useSavedOrder = false): ColumnLayout {
  const stored = deserializeLayout(config.columnLayout);
  const ids = properties.map(p => p.id);
  // Standalone tables follow their schema. The workspace also stores a
  // per-view order so moving a property never rearranges a different view.
  const layout = mergeLayout(useSavedOrder ? stored : { ...stored, order: ids }, ids);
  const visible = config.visiblePropertyIds && new Set(config.visiblePropertyIds);
  for (const p of properties) {
    if (stored.widths[p.id] === undefined) {
      layout.widths[p.id] = p.id === primaryId ? 286 :
        p.type === "CHECKBOX" ? 112 : p.type === "TEXT" ? 214 : p.type === "NUMBER" ? 138 : 166;
    }
    if (visible && !visible.has(p.id) && p.id !== primaryId) layout.hidden[p.id] = true;
    else if (visible || p.id === primaryId) delete layout.hidden[p.id];
  }
  return layout;
}

export function layoutPatch(next: ColumnLayout, ids: string[], primaryId?: string) {
  const merged = mergeLayout(next, ids);
  if (primaryId) delete merged.hidden[primaryId];
  const visible = merged.order.filter(id => id !== primaryId && !merged.hidden[id]);
  return {
    columnLayout: serializeLayout(merged),
    // Preserve "all columns" as the absence of a whitelist, so newly
    // created properties also appear when other tabs refresh the schema.
    visiblePropertyIds: Object.keys(merged.hidden).length ? visible : undefined,
  };
}

/** The onscreen order can differ from query order after sorting or folding. */
export function previewOrder(visibleIds: string[], rows: { id: string }[], selected: string) {
  const allowed = new Set(rows.map(row => row.id));
  const order = [...new Set(visibleIds)].filter(id => allowed.has(id));
  return order.includes(selected) ? order : rows.map(row => row.id);
}
