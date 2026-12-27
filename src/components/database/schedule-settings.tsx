"use client";

import { CalendarDays, Clock, GanttChartSquare, ListEnd } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { timelineScales, type ScheduleConfig } from "@/lib/calendar-schedule";
import type { ViewConfig } from "@/lib/database-query";
import type { DBProperty } from "./database-types";
import { Choice } from "./gallery-settings";
import { scheduleProperties } from "./schedule-controls";

export function timelineScaleOptions(zh: boolean) {
  const labels = zh ? ["小时", "天", "周", "月", "季度", "年"] : ["Hours", "Day", "Week", "Month", "Quarter", "Year"];
  return timelineScales.map((id, i) => ({ id, name: labels[i] }));
}

export function ScheduleSettings({ config, properties, onChange, locale, timeline }: {
  config: ViewConfig;
  properties: DBProperty[];
  onChange: (patch: Partial<ViewConfig>) => void;
  locale: string;
  timeline: boolean;
}) {
  const zh = locale.startsWith("zh");
  const layout = config.schedule ?? {};
  const {start, end, dates} = scheduleProperties(properties, layout);
  const patch = (next: ScheduleConfig) => onChange({schedule: {...layout, ...next}});
  return (
    <div className="db-gallery-settings">
      <hr />
      {start && <Choice label={timeline ? (zh ? "时间轴依据" : "Show timeline by") : (zh ? "日历依据" : "Show calendar by")}
        icon={<CalendarDays />} options={dates} value={start.id} change={propertyId => patch({propertyId})} />}
      {timeline && dates.length > 1 && <Choice label={zh ? "结束日期" : "End date"} icon={<ListEnd />}
        options={[{id: "", name: zh ? "使用同一属性" : "Same property"}, ...dates.filter(field => field.id !== start.id)]}
        value={end?.id ?? ""} change={id => patch({endPropertyId: id || undefined})} />}
      {timeline ? <>
        <Choice label={zh ? "时间刻度" : "Time scale"} icon={<Clock />} options={timelineScaleOptions(zh)}
          value={layout.scale ?? "month"} change={id => patch({scale: id as ScheduleConfig["scale"]})} />
        <Switch size="sm" label={zh ? "显示表格" : "Show table"} checked={!!layout.showTable}
          onCheckedChange={showTable => patch({showTable})} />
      </> : <Choice label={zh ? "日历显示方式" : "Show calendar as"} icon={<GanttChartSquare />}
        options={[{id: "month", name: zh ? "月" : "Month"}, {id: "week", name: zh ? "周" : "Week"}]}
        value={layout.calendar ?? "month"} change={id => patch({calendar: id === "week" ? "week" : "month"})} />}
      <Switch size="sm" label={zh ? "显示页面图标" : "Show page icon"}
        checked={!layout.hideIcon} onCheckedChange={show => patch({ hideIcon: !show })} />
      {!timeline && <Switch size="sm" label={zh ? "所有属性自动换行" : "Wrap all properties"}
        checked={!!layout.wrap} onCheckedChange={wrap => patch({wrap})} />}
    </div>
  );
}
