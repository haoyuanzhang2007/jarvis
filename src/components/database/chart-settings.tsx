"use client";

import {
  ArrowDownUp, CalendarDays, ChartNoAxesCombined,
  ChevronDown, Diamond, GalleryVerticalEnd, Layers, PaintBucket, Sigma,
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Tooltip } from "@/components/ui/tooltip";
import { chartDimensions } from "@/lib/chart-data";
import {
  chartAggregate, chartFunctions, chartKind, chartPeriods, chartSizes, chartSorts, type ChartOptions,
} from "@/lib/chart-options";
import { dateDimension } from "@/lib/chart-categories";
import { TAG_PALETTE } from "@/lib/design-tokens";
import type { ViewConfig } from "@/lib/database-query";
import type { DBProperty } from "./database-types";
import { Choice } from "./gallery-settings";

import {shapes} from "./chart-shapes";

export function ChartSettings({config, properties, locale, onChange}: {
  config: ViewConfig; properties: DBProperty[]; locale: string; onChange: (patch: Partial<ViewConfig>) => void;
}) {
  const zh = locale.startsWith("zh");
  const kind = chartKind(config.chartType);
  const options = config.chart ?? {};
  const {axis,split,value,fields,allowed} = chartDimensions(properties,kind,options,config.groupByPropertyId);
  const fn = chartAggregate(config.chartAggregate, value?.type);
  const round = kind === "pie" || kind === "donut";
  const single = kind === "number";
  const cartesian = !round && !single;
  const order = options.sort ?? (dateDimension(axis) ? "ascending" : "manual");
  const patch = (change: ChartOptions) => onChange({chart:{...options,...change}});
  const choices = (keys:readonly string[], en:string[], cn: string[]) =>
    keys.map((id,i)=>({id,name:(zh ? cn : en)[i]}));
  const toggle = (key: keyof ChartOptions, label: string, fallback = false) => (
    <Switch size="sm" label={label} checked={Boolean(options[key] ?? fallback)}
      onCheckedChange={next => patch({[key]:next})} />
  );
  const palette = options.palette ?? "auto";
  return (
    <div className="db-gallery-settings db-chart-settings">
      <hr />
      <p className="db-choice-label">{zh ? "图表类型" : "Chart type"}</p>
      <div className="db-chart-types">
        {shapes.map(({id,en,zh:cn,icon:Icon})=>(
          <Tooltip key={id} label={zh ? cn : en}>
            <button type="button" className="focus-ring" aria-label={zh ? cn : en} aria-pressed={kind===id}
              onClick={()=>onChange({chartType:id,chart:{...options,hidden:undefined}})}><Icon size={20} /></button>
          </Tooltip>
        ))}
      </div>
      {!single && <>
        <p className="db-choice-label">{round ? zh ? "数据" : "Data" : kind==="bar" ? zh ? "Y 轴" : "Y axis" : zh ? "X 轴" : "X axis"}</p>
        <Choice icon={<ChartNoAxesCombined />} label={zh ? "显示内容" : "What to show"} value={axis?.id ?? "all"}
          options={[{id:"all",name:zh ? "全部页面" : "All pages"},...fields]}
          change={id=>patch({axis:id,hidden:undefined,sort:undefined,split:split?.id === id ? undefined : split?.id})} />
        {dateDimension(axis) && <Choice icon={<CalendarDays />} label={zh ? "日期分组" : "Date by"} value={options.period ?? "day"}
          options={choices(chartPeriods,["Day","Week","Month","Quarter","Year"],["天","周","月","季度","年"])}
          change={id=>patch({period:id as ChartOptions["period"],hidden:undefined})}/>}
        {axis && <>
          <Choice icon={<ArrowDownUp />} label={zh ? "排序方式" : "Sort by"} value={order}
            options={choices(chartSorts,["Default","Ascending","Descending","Highest first","Lowest first"],["默认","升序","降序","数值从高到低","数值从低到高"])}
            change={id=>patch({sort:id as ChartOptions["sort"]})} />
          {toggle("omitEmpty",zh ? "隐藏空白分组" : "Hide empty groups")}
          {!round && toggle("omitZeros",zh ? "忽略零值" : "Omit zero values")}
        </>}
      </>}
      <p className="db-choice-label">{cartesian ? (kind==="bar" ? zh ? "X 轴" : "X axis" : zh ? "Y 轴" : "Y axis") : zh ? "数值" : "Value"}</p>
      <Choice icon={<Diamond />} label={zh ? "数值" : "Measure"} value={value?.id ?? ""}
        options={[{id:"",name:zh ? "计数" : "Count"}, ...allowed]}
        change={id=>onChange({chart:{...options,value:id || undefined},chartAggregate:chartAggregate(null,allowed.find(p=>p.id===id)?.type)})} />
      {value && <Choice icon={<Sigma />} label={zh ? "计算" : "Calculate"} value={fn}
        options={chartFunctions(value.type).map(item=>({id:item.id,name:item.label}))}
        change={chartAggregate=>onChange({chartAggregate})} />}
      {cartesian && <Choice icon={<Layers />} label={zh ? "分组依据" : "Group by"} value={split?.id ?? ""}
        options={[{id:"",name:zh ? "无" : "None"},...fields.filter(p=>p!==axis)]}
        change={id=>patch({split:id || undefined, hidden:undefined})} />}
      {cartesian && order==="ascending" && (fn==="count" || fn==="sum") && toggle("cumulative",zh ? "累计" : "Cumulative")}
      <hr />
      <p className="db-choice-label">{zh ? "样式" : "Style"}</p>
      <Choice label={zh ? "颜色" : "Color"} icon={<PaintBucket />} value={palette}
        options={[{id:"auto",name:zh ? "自动" : "Auto"},{id:"colorful",name:zh ? "多彩" : "Colorful"},
          ...TAG_PALETTE.map(id=>({id,name:id[0].toUpperCase()+id.slice(1)}))]}
        change={id=>patch({palette:id as ChartOptions["palette"]})} />
      <details>
        <summary className="db-settings-link"><ChevronDown />{zh ? "更多样式选项" : "More style options"}</summary>
        <Choice label={zh ? "高度" : "Height"} icon={<GalleryVerticalEnd />} value={options.height ?? "medium"}
          options={choices(chartSizes,["Small","Medium","Large","Extra large"],["小","中","大","超大"])}
          change={id=>patch({height:id as ChartOptions["height"]})} />
        {cartesian && <>
          {toggle("grid",zh ? "网格线" : "Grid lines", true)}
          {toggle("names",zh ? "坐标轴名称" : "Axis names")}
        </>}
        {!single && toggle("labels",zh ? "数据标签" : "Data labels")}
        {round && options.labels && toggle("percent",zh ? "显示百分比" : "Show percentages")}
        {kind==="donut" && toggle("center",zh ? "中心显示数值" : "Show value in center",true)}
        {kind==="line" && <>
          {toggle("smooth",zh ? "平滑折线" : "Smooth line")}
          {toggle("gradient",zh ? "渐变区域" : "Gradient area")}
        </>}
        {!single && kind!=="line" && palette!=="auto" && palette!=="colorful" &&
          toggle("byValue",zh ? "按数值着色" : "Color by value")}
        {!single && toggle("legend",zh ? "图例" : "Legend",true)}
        {options.hidden?.length ? <button type="button" className="db-settings-link focus-ring"
          onClick={()=>patch({hidden:undefined})}>{zh ? "显示所有分组" : "Show all groups"}</button> : null}
      </details>
      <hr />
    </div>
  );
}
