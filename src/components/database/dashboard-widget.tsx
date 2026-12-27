"use client";
import { memo, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft, FileText } from "lucide-react";
import { AGGREGATION_FUNCTIONS } from "@/lib/aggregations";
import { chartKind } from "@/lib/chart-options";
import {
  applyView,
  formatCell,
  getValue,
  parseViewConfig,
  rowValue,
  searchViewRows,
  visibleColumns,
} from "@/lib/database-query";
import { inViewOrder } from "@/lib/view-order";
import { widgetFieldSupported, type Widget } from "@/lib/dashboard";
import type { CanvasProps } from "./database-canvas";
import type { DBProperty, DBRow, DBView } from "./database-types";

const Calendar = dynamic(
  () => import("./timeline-chart-views").then((m) => m.CalendarView),
  { ssr: false },
);
const Timeline = dynamic(
  () => import("./timeline-chart-views").then((m) => m.TimelineView),
  { ssr: false },
);
const Chart = dynamic(
  () => import("./timeline-chart-views").then((m) => m.ChartView),
  { ssr: false },
);

type Props = Pick<
  CanvasProps,
  "rows" | "properties" | "locale" | "workspaceSlug" | "computed" | "open"
> & { widget: Widget; source?: DBView };
export function widgetFields(widget: Widget, properties: DBProperty[]) {
  return properties.filter(
    (p) => !p.config?.primary && widgetFieldSupported(widget.kind, p.type),
  );
}
// During handle drags only grid tracks change, not the record data.
export const DashboardWidget = memo(function DashboardWidget({
  rows: input,
  properties,
  locale,
  widget,
  source,
  computed,
  open,
  workspaceSlug,
}: Props) {
  const zh = locale.startsWith("zh");
  const [focus, setFocus] = useState<string>();
  const [limit, setLimit] = useState(32);
  const base = parseViewConfig(source?.config);
  const filtered = source ? applyView(input, properties, base).rows : input;
  const sorted =
    source && !base.sorts?.length
      ? inViewOrder(
          filtered,
          source.type === "GALLERY" ? base.gallery?.order : base.itemOrder,
        )
      : filtered;
  const rows = searchViewRows(sorted, properties, base, widget.search ?? "");
  const kind = widget.kind;
  if (widget.viewId && !source)
    return (
      <p className="dc-empty">{zh ? "原视图已移除" : "Source view removed"}</p>
    );
  const fields = widgetFields(widget, properties);
  const key = widget.propertyId ?? base.groupByPropertyId;
  const field =
    fields.find((p) => p.id === key) ??
    (kind === "COUNT"
      ? undefined
      : (fields.find((p) => p.type === "STATUS" || p.type === "SELECT") ??
        fields[0]));
  if (widget.propertyId && !fields.some((p) => p.id === widget.propertyId))
    return (
      <p className="dc-empty">{zh ? "所选属性已移除" : "Property removed"}</p>
    );
  if (kind === "TIMELINE" || kind === "CALENDAR") {
    const props = {
      locale,
      workspaceSlug,
      properties,
      rows,
      valueFor: getValue,
      computedFor: computed,
      schedule: widget.propertyId
        ? { ...base.schedule, propertyId: widget.propertyId }
        : base.schedule,
    };
    return kind === "TIMELINE" ? (
      <Timeline {...props} editable={false} />
    ) : (
      <Calendar {...props} />
    );
  }
  if (kind === "CHART" && source) {
    return (
      <Chart
        rows={rows}
        locale={locale}
        properties={properties}
        title={source.name}
        computedFor={computed}
        onOpenRow={open}
        groupByPropertyId={widget.propertyId ?? base.groupByPropertyId}
        chartType={chartKind(base.chartType)}
        options={base.chart}
        aggregateFn={
          AGGREGATION_FUNCTIONS.find((fn) => fn.id === base.chartAggregate)?.id
        }
      />
    );
  }
  const title = (row: DBRow) => row.title || (zh ? "无标题" : "Untitled");
  const cell = (row: DBRow, p: DBProperty) =>
    p.type === "CHECKBOX"
      ? (rowValue(row, p) as { checked?: boolean })?.checked
        ? "☑"
        : "☐"
      : (computed(row, p) ?? formatCell(rowValue(row, p), p));
  const visible = visibleColumns(properties, base).slice(1) as DBProperty[];
  const extra = visible.slice(
    0,
    kind === "TABLE" ? 6 : kind === "LIST" ? 1 : 2,
  );
  const record = (row: DBRow) => (
    <button
      type="button"
      key={row.id}
      className="dc-record focus-ring"
      onClick={() => open(row)}
    >
      <span title={title(row)}>
        <FileText size={15} />
        <span>{title(row)}</span>
      </span>
      {extra.map((p) => (
        <span key={p.id}>{cell(row, p)}</span>
      ))}
    </button>
  );
  const more = (length: number) =>
    length > limit ? (
      <button
        type="button"
        className="dc-action"
        onClick={() => setLimit((n) => n + 50)}
      >
        {zh ? "显示更多" : "Show more"}
      </button>
    ) : null;
  const total = zh ? "所有记录" : "All records";
  if (kind === "COUNT" && focus === undefined) {
    const value = field
      ? rows.reduce((sum, row) => {
          const raw = rowValue(row, field) as { number?: number };
          return sum + (Number.isFinite(raw?.number) ? Number(raw?.number) : 0);
        }, 0)
      : rows.length;
    return (
      <button
        type="button"
        className="dc-number focus-ring"
        onClick={() => setFocus(total)}
      >
        <span>{field ? (zh ? "求和 · " : "Sum · ") + field.name : total}</span>
        <strong>{value.toLocaleString(locale)}</strong>
      </button>
    );
  }
  const groups = new Map<string, DBRow[]>();
  if (kind === "BOARD" || kind === "CHART")
    for (const row of rows) {
      const label = field
        ? cell(row, field) || (zh ? "无内容" : "Empty")
        : total;
      const group = groups.get(label);
      if (group) group.push(row);
      else groups.set(label, [row]);
    }
  const empty = (
    <p className="dc-empty">
      {zh ? "没有符合条件的记录" : "No matching records"}
    </p>
  );
  if (focus !== undefined) {
    const subset = kind === "COUNT" ? rows : (groups.get(focus) ?? []);
    return (
      <div className="dc-list">
        <button
          type="button"
          className="dc-action"
          onClick={() => setFocus(undefined)}
        >
          <ArrowLeft size={14} />
          {focus} · {subset.length}
        </button>
        {subset.length ? subset.slice(0, limit).map(record) : empty}
        {more(subset.length)}
      </div>
    );
  }
  if (!rows.length) return empty;
  if (kind === "CHART") {
    const sorted = [...groups].sort((a, b) => b[1].length - a[1].length);
    return (
      <div className="dc-bars">
        <p>{field?.name ?? total}</p>
        {sorted.slice(0, limit).map(([label, list]) => (
          <button
            type="button"
            key={label}
            className="focus-ring"
            onClick={() => setFocus(label)}
          >
            <span title={label}>{label}</span>
            <i>
              <i
                style={{
                  width: `${(list.length * 100) / sorted[0][1].length}%`,
                }}
              />
            </i>
            <span>{list.length}</span>
          </button>
        ))}
        {more(sorted.length)}
      </div>
    );
  }
  if (kind === "BOARD") {
    return (
      <div className="dc-lanes">
        {[...groups].slice(0, limit).map(([label, list]) => (
          <div key={label}>
            <button
              type="button"
              className="dc-action"
              onClick={() => setFocus(label)}
            >
              {label} · {list.length}
            </button>
            {list.slice(0, 10).map(record)}
            {list.length > 10 && (
              <button
                type="button"
                className="dc-action"
                onClick={() => setFocus(label)}
              >
                + {list.length - 10}
              </button>
            )}
          </div>
        ))}
        {more(groups.size)}
      </div>
    );
  }
  if (kind === "TABLE") {
    const columns = `minmax(180px,1.5fr) repeat(${extra.length},minmax(122px,1fr))`;
    const columnStyle = {
      gridTemplateColumns: extra.length ? columns : "1fr",
      minWidth: 180 + extra.length * 122,
    };
    return (
      <div className="dc-grid" style={columnStyle}>
        <div className="dc-header">
          <span>
            {properties.find((p) => p.config?.primary)?.name ??
              (zh ? "名称" : "Name")}
          </span>
          {extra.map((p) => (
            <span key={p.id}>{p.name}</span>
          ))}
        </div>
        {rows.slice(0, limit).map(record)}
        {more(rows.length)}
      </div>
    );
  }
  return (
    <div className={kind === "GALLERY" ? "dc-cards" : "dc-list"}>
      {rows.slice(0, limit).map(record)}
      {more(rows.length)}
    </div>
  );
});
