import type { ViewConfig } from "./database-query";

/** A simple table keeps its small initial window. A filter, sort, grouping or
 * aggregate needs the tail too, even when nothing matches in the first window. */
export function needsAllRows(layout: string, config: ViewConfig, query: string, nested = false) {
  if (layout === "FORM") return false;
  return Boolean(query.trim() || nested || config.sorts?.length || config.filters?.length ||
    config.filterTree?.length || config.filterBuilder || config.groupByPropertyId ||
    config.itemOrder?.length || config.gallery?.order?.length ||
    ["CHART", "DASHBOARD", "CUSTOM", "BOARD", "CALENDAR", "TIMELINE", "MAP"].includes(layout));
}
