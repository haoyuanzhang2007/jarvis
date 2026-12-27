"use client";

import { type ReactNode, useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { groupRowsByProperty, visibleGroups } from "@/lib/board-groups";
import type { ViewConfig } from "@/lib/database-query";
import { t } from "@/lib/i18n";
import type { DBProperty, DBRow } from "./database-types";
import { OptionChip } from "./status-cell";

type NewGroup = { propertyId: string; optionId: string | null };

/** Split a list or gallery into the same buckets the group picker edits. */
export function ViewGroups({
  properties, rows, config, locale, create, children, loading,
}: {
  properties: DBProperty[];
  rows: DBRow[];
  config: ViewConfig;
  locale: string;
  create?: (group?: NewGroup) => void;
  loading?: boolean;
  children: (items: DBRow[], add?: () => void) => ReactNode;
}) {
  const [folded, setFolded] = useState<string[]>([]);
  const by = properties.find(p => p.id === config.groupByPropertyId);
  const zh = locale.startsWith("zh");
  if (loading || !by || !["STATUS", "SELECT", "MULTI_SELECT"].includes(by.type)) return children(rows, create);
  const all = visibleGroups(groupRowsByProperty(rows, properties, by.id, { optionOrder: config.groupOrder }), config.visibleGroups);
  const groups = config.hideEmptyGroups && rows.length ? all.filter(group => group.rows.length) : all;
  if (!groups.length) return <p className="p-2 text-sm text-muted">{zh ? "所有分组均已隐藏" : "All groups are hidden"}</p>;
  return (
    <div className="db-view-groups">
      {groups.map(group => {
        const closed = folded.includes(group.key);
        const add = create && (() => create({ propertyId: by.id, optionId: group.optionId }));
        const option = by.config?.options?.find(o => o.id === group.optionId);
        const name = option?.name ?? (zh ? "无" + by.name : "No " + by.name);
        return (
          <section key={group.key} className="db-view-group">
            <div className="db-group-head">
              <button type="button" className="focus-ring" aria-expanded={!closed} aria-label={name}
                onClick={() => setFolded(keys => closed ? keys.filter(k => k !== group.key) : [...keys, group.key])}>
                <ChevronRight size={16} />
                {option ? <OptionChip option={option} status={by.type === "STATUS"} /> : name}
                <span className="text-sm tabular-nums text-muted">{group.rows.length}</span>
              </button>
              {add && <button type="button" className="db-tool focus-ring" onClick={add}
                aria-label={t(locale, "newPage") + " · " + name}><Plus /></button>}
            </div>
            <div className="db-group-fold" data-closed={closed || undefined} inert={closed}>
              <div>{children(group.rows, add)}</div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
