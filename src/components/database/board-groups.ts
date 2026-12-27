import { groupRowsByProperty, type BoardGroup } from "@/lib/board-groups";
import { hasStatusGroups, statusGroupColumns } from "@/lib/database-query";
import { t } from "@/lib/i18n";
import { inViewOrder } from "@/lib/view-order";
import type { DBProperty, DBRow } from "./database-types";

export type BoardColumn = BoardGroup<DBRow> & {
  // A named status bucket may not yet have a concrete option.
  assign?: string | null;
};

export function boardGroupProperty(properties: DBProperty[], id?: string | null) {
  const axes = properties.filter(p => ["STATUS", "SELECT", "MULTI_SELECT"].includes(p.type));
  return axes.find(p => p.id === id) ?? axes.find(p => p.type !== "MULTI_SELECT") ?? axes[0];
}

/** Both the card grid and the grouping controls use the same IDs, including
 * grouped Status columns whose keys differ from individual option IDs. */
export function boardColumns(
  rows: DBRow[], property: DBProperty, locale: string, groupOrder: string[] = [],
): BoardColumn[] {
  const empty = (locale.startsWith("zh") ? "无" + property.name : "No " + property.name.toLowerCase());
  if (!hasStatusGroups(property)) {
    return groupRowsByProperty(rows, [property], property.id, { optionOrder: groupOrder })
      .map(group => ({ ...group, label: group.optionId === null ? empty : group.label, assign: group.optionId }));
  }
  const labels: Record<string, string> = {
    todo: t(locale, "statusGroupTodo"), doing: t(locale, "statusGroupDoing"), done: t(locale, "statusGroupDone"),
  };
  return inViewOrder(statusGroupColumns(rows, [property], property.id, empty), groupOrder)
    .map(group => ({
      key: group.id, label: labels[group.id] ?? group.name, rows: group.rows, color: group.color,
      optionId: group.id === "__none" ? null : group.id,
      assign: group.id === "__none" ? null : property.config?.options?.find(option => option.group === group.id)?.id,
    }));
}
