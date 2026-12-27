"use client";

import { ChevronRight, Plus } from "lucide-react";
import { boardColumns } from "./board-groups";
import type { DBProperty, DBRow } from "./database-types";
import type { ViewConfig } from "@/lib/database-query";
import { OptionChip } from "./status-cell";

export type TimeGroup = {
  key: string;
  name: string;
  color: string;
  count: number;
  folded: boolean;
  status: boolean;
  add?: () => void;
  toggle: () => void;
};
export type TimeLane = { group: TimeGroup } | { row: DBRow };
export type TimeGrouping = {
  config?: ViewConfig;
  addInGroup?: (group: {propertyId: string; optionId: string | null}) => void;
};

/** The timeline and its optional table share one lane model. Dependency arrows
 * use lane indexes including headers so folding a group keeps them aligned. */
export function timeLanes(
  rows: DBRow[], properties: DBProperty[], locale: string, {config,addInGroup}: TimeGrouping,
  folded: string[], toggle: (key: string) => void,
): TimeLane[] {
  const by = config?.groupByPropertyId;
  const field = by ? properties.find(p => p.id === by && ["STATUS","SELECT"].includes(p.type)) : undefined;
  if (!field) return rows.map(row => ({row}));
  const lanes: TimeLane[] = [];
  for (const group of boardColumns(rows, field, locale, config?.groupOrder)) {
    if (config?.visibleGroups?.[group.key] === false ||
        (!group.rows.length && (config?.hideEmptyGroups || group.optionId === null))) continue;
    const closed = folded.includes(group.key);
    const optionId = group.assign;
    lanes.push({
      group: {
        key: group.key, name: group.label, color: group.color ?? "gray",
        count: group.rows.length, status: field.type === "STATUS", folded: closed,
        add: addInGroup && optionId !== undefined ? () => addInGroup({propertyId:field.id, optionId}) : undefined,
        toggle: () => toggle(group.key),
      },
    });
    if (!closed) for (const row of group.rows) lanes.push({row});
  }
  return lanes;
}

export function TimeGroupLabel({ group, zh }: { group: TimeGroup; zh: boolean }) {
  return <div className="db-time-group">
    <button type="button" className="focus-ring" aria-expanded={!group.folded} onClick={group.toggle}>
      <ChevronRight size={14}/>
      <OptionChip option={{ id: group.key, name: group.name, color: group.color }} status={group.status}/>
      <span>{group.count}</span>
    </button>
    {group.add && <button type="button" className="focus-ring" aria-label={(zh ? "新建页面 · " : "New page · ")+group.name} onClick={group.add}>
      <Plus size={15}/>
    </button>}
  </div>;
}
