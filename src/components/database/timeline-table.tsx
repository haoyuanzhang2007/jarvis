"use client";

import Link from "next/link";
import { useRef, type RefObject } from "react";
import { Check, ChevronDown, GripVertical, Plus } from "lucide-react";
import { TimeGroupLabel, type TimeLane } from "./timeline-groups";
import { DiscussionCount } from "./row-discussions";
import { PageGlyph } from "@/components/page-glyph";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { computeFooter, footerFunctionsForType, type FooterSpec } from "@/lib/footer-calculations";
import { AGGREGATION_FUNCTIONS } from "@/lib/aggregations";
import { moveToSlot } from "@/lib/view-order";
import { t } from "@/lib/i18n";
import { useFlipList } from "@/lib/layout-shift";
import { CardField } from "./card-field";
import { useSlotMove } from "./use-pointer-move";
import type { ScheduleProps } from "./schedule-controls";
import { removeFooterFunction, setFooterFunction } from "./view-settings-model";

export type TimeTableProps = {
  footer?: FooterSpec;
  onFooterChange?: (next: FooterSpec) => void;
  onAddRow?: () => void;
  onReorderRows?: (ids: string[]) => void;
  onReorderProperty?: (fromId: string, toId: string) => void;
};

export function TimelineTable({ props, lanes, panel, sync }: {
  lanes: TimeLane[];
  props: ScheduleProps & TimeTableProps;
  panel: RefObject<HTMLDivElement | null>;
  sync: () => void;
}) {
  const { locale, workspaceSlug, properties, rows, hidden, footer = [], onFooterChange,
    onReorderRows, onReorderProperty, onAddRow, valueFor } = props;
  const header = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const primary = properties.find(p => p.config?.primary);
  const fields = properties.filter(p => p !== primary && !hidden?.[p.id]);
  const indexes = fields.map(p => p.id);
  const ids = rows.map(row => row.id);
  const reorder = (from: string, to: string) => { if (from && to) onReorderRows?.(moveToSlot(ids, from, to)); };
  const columns = useSlotMove(header, "[data-db-column]", indexes, (from, to) => onReorderProperty?.(from, to));
  const items = useSlotMove(body, "[data-flip-id]", ids, reorder);
  useFlipList(body, [ids.join(",")]);
  const zh = locale.startsWith("zh");
  const calculations = computeFooter(footer, rows, { properties, valueFor });
  const name = (id: string) => AGGREGATION_FUNCTIONS.find(item => item.id === id)?.label;
  const count = rows.length;

  return (
    <div className="db-time-table" style={{maxWidth: 211 + fields.length * 142}} ref={panel} onScroll={sync}>
      <div style={{width: 210 + fields.length * 142, minWidth: "100%"}}>
        <div className="db-time-table-head" ref={header}>
          <span>{primary?.name ?? (zh ? "名称" : "Name")}</span>
          {fields.map(field => (
            <button type="button" key={field.id} data-db-column={field.id} className="focus-ring"
              data-over={columns.over === field.id || undefined} disabled={!onReorderProperty}
              onPointerDown={event => columns.grab(event, field.id)}
              onKeyDown={e => {
                if (!e.altKey || !["ArrowLeft","ArrowRight"].includes(e.key)) return;
                const to = indexes[indexes.indexOf(field.id) + (e.key === "ArrowRight" ? 1 : -1)];
                e.preventDefault();
                if (to) onReorderProperty?.(field.id, to);
              }}>
              {field.name}
            </button>
          ))}
        </div>
        <div ref={body}>
          {lanes.map(lane => {
            if ("group" in lane) return <div key={"group:" + lane.group.key} className="db-time-group-lane"><TimeGroupLabel group={lane.group} zh={zh}/></div>;
            const {row} = lane;
            const title = row.title || t(locale, "untitled");
            return (
              <div className="db-time-table-row" key={row.id} data-row-rail={row.id} data-flip-id={row.id} data-over={items.over === row.id || undefined}>
                <div>
                  {!!onReorderRows && <button type="button" className="focus-ring" aria-label={(zh ? "移动 " : "Move ") + title}
                    onPointerDown={e => items.grab(e, row.id)} onKeyDown={e => {
                      if (!e.altKey || !["ArrowDown","ArrowUp"].includes(e.key)) return;
                      e.preventDefault();
                      reorder(row.id, ids[ids.indexOf(row.id) + (e.key === "ArrowDown" ? 1 : -1)]);
                    }}><GripVertical size={15} /></button>}
                  <Link prefetch={false} className="focus-ring" href={`/w/${workspaceSlug}/${row.id}`} draggable={false}>
                    {!props.schedule?.hideIcon && <PageGlyph icon={row.icon} />}<span>{title}</span>
                  </Link>
                  <DiscussionCount row={row} locale={locale}/>
                </div>
                {fields.map(property => <dl key={property.id}>
                  <CardField property={property} value={valueFor(row, property.id)}
                    computed={props.computedFor?.(row, property)} />
                </dl>)}
              </div>
            );
          })}
        </div>
        <div className="db-time-table-footer">
          <div>
            {onAddRow ? <button type="button" className="focus-ring" onClick={onAddRow}>
              <Plus size={15} />{zh ? "新建页面" : "New page"}
            </button> : (zh ? `${count} 个页面` : `${count} pages`)}
          </div>
          {fields.map(field => {
            const result = calculations.find(item => item.propertyId === field.id);
            const title = result ? name(result.fn) + " " + result.display : zh ? "计算" : "Calculate";
            const set = onFooterChange;
            return (
              <div key={field.id}>
                {set ? <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className="focus-ring" aria-label={field.name + " · " + title}>
                      <span>{title}</span><ChevronDown size={13} />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="max-h-80 min-w-44 overflow-y-auto">
                    <DropdownMenuItem onSelect={() => set(removeFooterFunction(footer, field.id))}>
                      {zh ? "无" : "None"}{!result && <Check size={14} className="ms-auto" />}
                    </DropdownMenuItem>
                    {footerFunctionsForType(field.type).map(fn => (
                      <DropdownMenuItem key={fn} onSelect={() => set(setFooterFunction(footer, field.id, fn))}>
                        {name(fn)}{result?.fn === fn && <Check size={14} className="ms-auto" />}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu> : result && <span>{title}</span>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
