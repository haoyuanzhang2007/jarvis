"use client";

import { useId, type SVGProps } from "react";
import { chartDomain, chartPath, ellipsize, ringArc } from "@/lib/chart-geometry";
import type { ChartKind, ChartOptions } from "@/lib/chart-options";
import type { Plot, PlotPoint } from "@/lib/chart-data";
import type { TagHue } from "@/lib/design-tokens";
import type { DBRow } from "./database-types";

export type Datum = PlotPoint<DBRow>;
export type GraphicProps = {
  plot: Plot<DBRow>;
  kind: ChartKind;
  options: ChartOptions;
  width: number;
  height: number;
  locale: string;
  caption: string;
  show: (item: Datum | null, x?: number, y?: number) => void;
  open: (item: Datum) => void;
};
const ink = (hue: TagHue) => `var(--tag-${hue}-fg)`;
const muted = "var(--muted)";
const lineColor = "var(--border)";
const text = "var(--fg)";

function handlers(point:Datum, {show,open}:GraphicProps): SVGProps<SVGGElement> {
  return {
    role:"button",tabIndex:0,className:"db-plot-mark",
    "aria-label":point.label + ": " + point.display,
    onPointerMove:e=>show(point,e.clientX,e.clientY),
    onPointerLeave:()=>show(null),
    onFocus:e=>{
      const box=e.currentTarget.getBoundingClientRect();
      show(point, box.left+box.width/2,box.top);
    },
    onBlur:()=>show(null),
    onClick:()=>{show(null); open(point);},
    onKeyDown:e=>{
      if (e.key==="Enter" || e.key===" ") {e.preventDefault();show(null);open(point);}
      else if (e.key==="Escape") show(null);
    },
  };
}
function intensity(value:number, max:number, options:ChartOptions) {
  return options.byValue && options.palette && !["colorful","auto"].includes(options.palette)
    ? .28 + .72*Math.abs(value)/Math.max(max,.000001) : .87;
}

function RoundGraphic(props: GraphicProps) {
  const {width,height,plot,options,kind}=props;
  const values = plot.data.flatMap(col=>col.points).filter(point=>point.value!=null && point.value>0);
  const sum = values.reduce((n,p)=>n+(p.value ?? 0),0);
  const radius = Math.min(width,height)*.45;
  const inner = kind==="pie" ? 0 : radius*.64;
  const maximum = Math.max(...values.map(p=>p.value ?? 0),0);
  let consumed = 0;

  return (
    <g transform={`translate(${width/2} ${height/2})`}>
      {values.map(p=>{
        const fraction=(p.value ?? 0)/sum;
        const start=consumed;
        consumed += fraction;
        const theta=(start+fraction/2)*2*Math.PI;
        const distance=(inner+radius)*(inner ? .5 : .65);
        const label = options.percent ? Math.round(fraction*1000)/10+"%" : p.display;
        return (
          <g key={p.key} {...handlers(p,props)}>
            <path d={ringArc(start,consumed,radius,inner)} fill={ink(p.hue)}
              fillOpacity={intensity(p.value!,maximum,options)} stroke="var(--bg)" strokeWidth={values.length>1 ? 2 : 0}
              className="db-plot-arc" />
            {options.labels && 2*Math.PI*distance*fraction>label.length*8+6 &&
              <text x={Math.sin(theta)*distance} y={-Math.cos(theta)*distance} dy=".34em" textAnchor="middle"
                fontWeight="600" fill="var(--action-fg)">{label}</text>}
          </g>
        );
      })}
      {inner>0 && options.center!==false && <g pointerEvents="none" textAnchor="middle">
        <text y={-2} fontSize={Math.min(32,inner*2/Math.max(2,plot.total.display.length*.62))} fontWeight="600" fill={text}>
          {plot.total.display}
        </text>
        <text y={20} fill={muted}>{ellipsize(props.caption,inner*1.58)}</text>
      </g>}
    </g>
  );
}

function CartesianGraphic(props: GraphicProps) {
  const {plot,options,kind,width,height,locale,caption}=props;
  const id = useId().replace(/[^\w-]/g,"");
  const horizontal=kind==="bar";
  const line=kind==="line";
  const left=horizontal ? Math.min(150,width*.24) : options.names ? 84 : 58;
  const right=width-(horizontal ? options.labels ? 75 : 28 : 20);
  const top=options.labels ? 28 : 20;
  const bottom=height-(options.names ? 53 : 30);
  const w=right-left, h=bottom-top;
  const {data}=plot;
  const domain=chartDomain(data.flatMap(col=>col.points.map(p=>p.value)), 4,
    ["count","countValues","countEmpty"].includes(plot.fn));
  const max=Math.max(domain.hi,-domain.lo);
  const parts=Math.max(1,plot.split ? plot.active.length : 1);
  const slots=Math.max(1,data.length);
  const spacing = (horizontal ? h : w)/slots;
  const band = Math.max(1,Math.min(horizontal?42:92,(spacing*.69)/parts));
  const unit = (v:number)=> horizontal ? left + domain.ratio(v)*w : bottom-domain.ratio(v)*h;
  const category = (i:number) => (horizontal?top:left) + spacing*(i+.5);
  const zero=unit(0);
  const tick = new Intl.NumberFormat(locale,{
    maximumFractionDigits:3, notation:max>9999 ? "compact" : "standard",
    style:plot.fn.startsWith("percent") || plot.value?.config?.format==="percent" && !plot.fn.startsWith("count") ? "percent" : "decimal",
  });
  const xTitle = plot.axis?.name ?? (locale.startsWith("zh") ? "页面" : "Pages");
  return (
    <g>
      {domain.marks.map(v=>(
        <g key={v}>
          {(v===0 || options.grid!==false) && <line x1={horizontal?unit(v):left} x2={horizontal?unit(v):right}
            y1={horizontal?top:unit(v)} y2={horizontal?bottom:unit(v)}
            stroke={v===0?"var(--border-strong)":lineColor} strokeDasharray={v===0 ? undefined : "3 4"} />}
          <text x={horizontal?unit(v):left-11} y={horizontal?bottom+21:unit(v)+4}
            fill={muted} textAnchor={horizontal?"middle":"end"}>{tick.format(v)}</text>
        </g>
      ))}
      {options.names && <>
        <text fill={muted} x={(left+right)/2} y={height-4} textAnchor="middle">{horizontal?caption:xTitle}</text>
        <text fill={muted} textAnchor="middle" transform={`translate(14 ${(top+bottom)/2}) rotate(-90)`}>
          {ellipsize(horizontal?xTitle:caption,h)}
        </text>
      </>}
      {data.map((col,i) => (
        <text key={col.key} x={horizontal ? left-10 : category(i)} y={horizontal?category(i)+4:bottom+21}
          fill={muted} textAnchor={horizontal?"end":"middle"}>
          {ellipsize(col.label,(horizontal ? left : spacing)-14)}
        </text>
      ))}
      {line && Array.from({length:parts},(_,j)=>{
        const dots=data.flatMap((col,i)=>{
          const v=col.points[j]?.value;
          return v==null ? [] : [{x:category(i),y:unit(v)}];
        });
        if (dots.length<2) return null;
        const d=chartPath(dots,!!options.smooth);
        const hue=ink(plot.active[j]?.hue ?? "blue");
        const gradient=`shade-${id}-${j}`;
        return (
          <g key={j}>
            {options.gradient && <>
              <defs>
                <linearGradient id={gradient} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor={hue} stopOpacity=".24" />
                  <stop offset="100%" stopColor={hue} stopOpacity=".015" />
                </linearGradient>
              </defs>
              <path d={d+` L ${dots.at(-1)!.x} ${zero} L ${dots[0].x} ${zero} Z`} fill={`url(#${gradient})`} />
            </>}
            <path d={d} stroke={hue} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" fill="none" className="db-plot-line" />
          </g>
        );
      })}

      {data.map((col,i)=>
        col.points.map((point,j)=>{
          if (point.value==null) return null;
          const amount=point.value;
          const at=category(i)+(j-(parts-1)/2)*band;
          const far=unit(amount);
          const length=Math.max(1.2, Math.abs(far-zero));
          const x=horizontal?Math.min(far,zero):at-band/2+1;
          const y=horizontal?at-band/2+1:Math.min(far,zero);
          const fill=ink(line && !plot.split && !options.palette && !plot.axis?.config?.options ? plot.active[0]?.hue ?? "blue" : point.hue);
          return (
            <g key={JSON.stringify([col.key,point.key])} {...handlers(point,props)}>
              {line ? <>
                <circle cx={category(i)} cy={far} r={10} fill="transparent"/>
                <circle cx={category(i)} cy={far} r={4.5} fill={fill} stroke="var(--bg)" strokeWidth={1.5} className="db-plot-dot" />
              </> : <rect x={x} y={y} width={horizontal ? length : Math.max(1,band-2)}
                height={horizontal?Math.max(1,band-2):length}
                rx={Math.min(5,band/4,length/2)} fill={fill} fillOpacity={intensity(amount,max,options)}
                className="db-plot-bar" data-horizontal={horizontal||undefined}
                style={{transformOrigin:horizontal?zero+"px center":"center "+zero+"px"}} />}
              {options.labels && (horizontal || band>point.display.length*7 || line) &&
                <text x={horizontal?far+(amount>=0?7:-7):line?category(i):at} y={horizontal?at+4:far+(amount>=0?-10:15)}
                  textAnchor={horizontal?(amount>=0?"start":"end"):"middle"} fontWeight="500" fill={text}>{point.display}</text>}
            </g>
          );
        }))}
    </g>
  );
}

export function ChartGraphic(props: GraphicProps) {
  const {kind, width, height, plot, caption}=props;
  const point=plot.data[0]?.points[0];
  const round=kind==="pie" || kind==="donut";
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="db-chart-svg" role="group" aria-label={caption}
      data-testid={kind==="line" ? "chart-line" : kind==="number" ? "chart-number" : round ? "chart-pie" : "chart-bar"}
      viewBox={`0 0 ${width} ${height}`} width={width} height={height} fontSize={12}>
      {kind==="number" && point ? (
        <g textAnchor="middle" {...handlers(point,props)}>
          <rect width={width} height={height} fill="transparent" />
          <text x={width/2} y={height/2+10} fontWeight="620" fontSize={Math.min(82,height*.27,width/(1+point.display.length*.65))}
            fill={!props.options.palette || props.options.palette==="auto" ? text : ink(point.hue)}>{point.display}</text>
          <text x={width/2} y={height/2+44} fontSize={15} fill={muted}>{ellipsize(caption,width*.9,15)}</text>
        </g>
      ) : round ? <RoundGraphic {...props} /> : <CartesianGraphic {...props} />}
    </svg>
  );
}
