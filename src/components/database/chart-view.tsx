"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { BarChart3, ChartNoAxesCombined, ChevronDown, Ellipsis, List, Search, Table, X } from "lucide-react";
import { Title } from "@radix-ui/react-dialog";
import { Dialog, DialogContent, DialogClose } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PageGlyph } from "@/components/page-glyph";
import { EmptyState } from "@/components/ui/empty-state";
import { weekStartsOnForLocale } from "@/components/ui/calendar-grid";
import { useWeekStart } from "@/components/ui/week-start";
import { AGGREGATION_FUNCTIONS, type AggregationFn } from "@/lib/aggregations";
import { buildPlot } from "@/lib/chart-data";
import { chartHeights, type ChartKind, type ChartOptions, type ChartFilter } from "@/lib/chart-options";
import type { ChartLimitOptions } from "@/lib/charts";
import { t } from "@/lib/i18n";
import type { DBProperty, DBRow } from "./database-types";
import { CardField } from "./card-field";
import { ChartExport } from "./chart-export";
import { ChartGraphic, type Datum } from "./chart-graphic";

export type ChartProps = {
  properties: DBProperty[];
  rows: DBRow[];
  locale: string;
  groupByPropertyId?: string | null;
  chartType?: ChartKind;
  aggregateFn?: AggregationFn;
  valuePropertyId?: string | null;
  sortCategories?: "asc" | "desc";
  showEmpty?: boolean;
  limitSlices?: ChartLimitOptions;
  loading?: boolean;
  options?: ChartOptions;
  title?: string;
  databaseId?: string;
  viewId?: string;
  onOptions?: (next: ChartOptions) => void;
  onSave?: (filter: ChartFilter) => void;
  onOpenRow?: (row: DBRow) => void;
  onSettings?: () => void;
  computedFor?: (row: DBRow, property: DBProperty) => string | undefined;
};

function Breakdown({point, props, close}: {point:Datum; props:ChartProps; close:()=>void}) {
  const [query, setQuery] = useState("");
  const zh = props.locale.startsWith("zh");
  const [visible, setVisible] = useState(100);
  const rows = useMemo(()=>{
    const term=query.trim().toLowerCase();
    return term?point.rows.filter(row=>row.title.toLowerCase().includes(term)):point.rows;
  },[point.rows,query]);
  const fields = props.properties.filter(p=>!p.config?.primary);
  const primary = props.properties.find(p=>p.config?.primary);
  const save = props.onSave;
  const filter = point.filter;
  return (
    <Dialog open onOpenChange={open=>{ if (!open) close(); }}>
      <DialogContent className="db-chart-details" aria-describedby={undefined}>
        <header>
          <div><ChartNoAxesCombined size={16}/><Title>{point.label}</Title><span>{point.display}</span></div>
          {save && filter && <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" className="db-tool focus-ring" aria-label={zh?"明细选项":"Drilldown options"}><Ellipsis /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={()=>{close();save(filter);}}><Table size={16} />{zh?"另存为表格视图":"Save as table view"}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>}
          <DialogClose asChild><button type="button" className="db-tool focus-ring" aria-label={t(props.locale,"close")}><X /></button></DialogClose>
        </header>
        <div className="db-chart-table-bar">
          <Table size={16} /><span>{zh?"表格":"Table"}</span>
          <small>{zh ? `${rows.length} 个页面` : rows.length + (rows.length===1 ? " page" : " pages")}</small>
          <label><Search size={15}/><input value={query} type="search" placeholder={t(props.locale,"search")}
            aria-label={t(props.locale,"search")} onChange={e=>{setVisible(100);setQuery(e.currentTarget.value)}} /></label>
        </div>
        <div className="db-chart-rows scrollbar-thin">
          <table>
            <thead><tr><th>{primary?.name ?? "Name"}</th>{fields.map(p=><th key={p.id}>{p.name}</th>)}</tr></thead>
            <tbody>
              {rows.slice(0,visible).map(row=>(
                <tr key={row.id}>
                  <td>
                    <button type="button" className="focus-ring" onClick={()=>{close();props.onOpenRow?.(row);}}
                      disabled={!props.onOpenRow}>
                      <PageGlyph icon={row.icon} /><span>{row.title || t(props.locale,"untitled")}</span>
                    </button>
                  </td>
                  {fields.map(property=><td key={property.id}><dl>
                    <CardField property={property} value={row.propertyValues.find(cell=>cell.propertyId===property.id)?.value}
                      computed={props.computedFor?.(row,property)}/>
                  </dl></td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {visible<rows.length&&<button className="db-chart-more focus-ring" type="button" onClick={()=>setVisible(n=>n+100)}>
            {zh?"再加载 "+Math.min(100,rows.length-visible)+" 条":"Load "+Math.min(100,rows.length-visible)+" more"}
          </button>}
          {!rows.length && <p>{zh?"没有匹配的页面":"No matching pages"}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ChartSurface(props:ChartProps) {
  const {properties, rows, locale, groupByPropertyId: groupBy, aggregateFn: aggregate, chartType:kind="vertical",
    sortCategories, showEmpty, valuePropertyId, limitSlices: limit, onOptions, onSettings } = props;
  const zh=locale.startsWith("zh");
  const [localHidden,setLocalHidden] = useState<string[]>();
  const [selection, select] = useState<"total" | {column:string;series:string} | null>(null);
  const [tip, hover] = useState<{item: Datum; x:number; y:number} | null>(null);
  const region = useRef<HTMLDivElement>(null);
  const [available, resize] = useState(760);
  const weekStart = useWeekStart(weekStartsOnForLocale(locale));
  const options = useMemo<ChartOptions>(() => ({
    ...props.options,
    ...(sortCategories ? {sort:sortCategories==="desc" ? "highest" : "lowest"} : {}),
    ...(showEmpty===false ? {omitEmpty:true} : {}),
    ...(valuePropertyId ? {value:valuePropertyId} : {}),
    ...(localHidden ? {hidden:localHidden} : {}),
  }),[props.options,sortCategories,showEmpty,valuePropertyId,localHidden]);
  const plot = useMemo(()=>buildPlot({rows, properties, locale, weekStart, kind, options, groupBy, aggregate, limit}),
    [rows,properties,locale,weekStart,kind,options,groupBy,aggregate,limit]);
  const grouped = !!plot.split;
  const label = AGGREGATION_FUNCTIONS.find(f=>f.id===plot.fn)?.label ?? "";
  const caption = (plot.value ? plot.value.name + " · " + label : zh?"计数":"Count") +
    (plot.running ? (zh?" · 累计":" · Cumulative") : "");
  const single = kind==="number";
  const legend = !single && (options.legend!==false || !plot.active.length);
  const count = plot.data.length;
  const groups = grouped ? plot.active.length : 1;
  const width = Math.max(330,available,
    kind==="vertical" || kind==="line" ? Math.min(11800,84+count*Math.max(48,groups*16)) : 0);
  const height = Math.max(chartHeights[options.height??"medium"],kind==="bar" ? Math.min(11000,64+count*Math.max(34,groups*15)) : 0);
  const hasData = rows.length && plot.active.length && count;
  const toggle = (key:string) => {
    const hidden = new Set(options.hidden);
    if (hidden.has(key)) hidden.delete(key); else hidden.add(key);
    if (onOptions) onOptions({ ...options, hidden: Array.from(hidden) });
    else setLocalHidden(Array.from(hidden));
  };
  const show = (item:Datum|null,x=0,y=0) => {
    if (!item || !region.current) {hover(null);return;}
    const rect = region.current.getBoundingClientRect();
    hover({item,x:Math.max(0,Math.min(rect.width-210,x-rect.left+12)),y:y-rect.top-55});
  };
  useLayoutEffect(()=>{
    const element=region.current;
    if (!element) return;
    const update=()=>resize(Math.max(330,Math.floor(element.clientWidth)));
    update();
    if (typeof ResizeObserver==="undefined") return;
    const observer=new ResizeObserver(update);
    observer.observe(element);
    return ()=>observer.disconnect();
  },[]);
  // Store the category, not a stale copy of the rows. When another window
  // edits a value, an open breakdown must agree with the updated graph.
  const point=useMemo<Datum|undefined>(()=>{
    if (!selection) return;
    if (selection!=="total")
      return plot.data.find(group=>group.key===selection.column)?.points.find(p=>p.key===selection.series);
    const visible = new Map(plot.data.flatMap(group=>group.points.flatMap(d=>d.rows.map(row=>[row.id,row] as const))));
    return {key:"all",label:caption,hue:"blue",rows:[...visible.values()],...plot.total};
  },[selection,plot,caption]);
  const open=(datum:Datum)=>{
    const column=plot.data.find(group=>group.points.includes(datum));
    if(column)select({column:column.key,series:datum.key});
  };
  return (
    <div className="db-chart" ref={region}>
      <header>
        <button type="button" className="focus-ring" disabled={!onSettings} onClick={onSettings}>
          {single ? props.title || caption : [plot.axis?.name,caption].filter(Boolean).join(" · ")}
          {onSettings && <ChevronDown size={14} />}
        </button>
        {!!hasData && <button type="button" className="db-tool focus-ring" onClick={()=>select("total")} title={zh?"查看数据":"View data"}
          aria-label={zh?"查看数据":"View data"}><List /></button>}
        {!!hasData && props.databaseId && props.viewId && <ChartExport host={region} locale={locale}
          title={props.title || caption} databaseId={props.databaseId} viewId={props.viewId} />}
      </header>

      {hasData ? (
        <div className="db-chart-scroll scrollbar-thin" onScroll={()=>hover(null)} key={kind}>
          <ChartGraphic {...{plot,options,width,height,locale,show,caption,kind}} open={open} />
        </div>
      ) : (
        <EmptyState variant="compact" icon={<BarChart3 size={20}/>} title={t(locale,"noDataYet")}
          description={plot.palette.length && !plot.active.length ? (zh?"选择图例重新显示分组。":"Select a legend item to show its group.") :
            (kind==="donut" || kind==="pie") && rows.length ? (zh?"环形图和饼图仅显示正数。":"Donut and pie charts show positive values.") : t(locale,"dbNoRowsHint")} />
      )}
      {tip && <div className="db-plot-tip" role="tooltip" style={{left:tip.x,top:tip.y}}>
        <span><i style={{background:`var(--tag-${tip.item.hue}-fg)`}}/>{tip.item.label}</span><b>{tip.item.display}</b>
      </div>}
      {legend && !!plot.palette.length && <div className="db-chart-legend" data-testid="chart-legend">
        {plot.palette.map(item=>{
          const point=plot.data.find(group=>group.key===item.key)?.points[0];
          return <button type="button" key={item.key} className="focus-ring" aria-pressed={!item.hidden}
            aria-label={item.label} onClick={()=>toggle(item.key)}>
            <i className={`tag tag-${item.hue}`} style={{background:`var(--tag-${item.hue}-fg)`}} />
            <span>{item.label}</span>
            {!grouped && point && <span className="sr-only">{item.label + ": " + point.display}</span>}
          </button>;
        })}
      </div>}
      {plot.truncated && <small>{zh?"仅显示前 200 个分组和 50 个子组。":"Showing up to 200 groups and 50 subgroups."}</small>}
      {point && <Breakdown point={point} props={props} close={()=>select(null)} />}
    </div>
  );
}
