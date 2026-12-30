"use client";

import { isTauri } from "@tauri-apps/api/core";
import { stageChartImageAction } from "@/server/actions/chart-image";
import { isSvgSafe } from "./svg-safety";

const ns = "http://www.w3.org/2000/svg";
const tags = new Set(["g","rect","line","circle","text","path","defs","linearGradient","stop"]);
const allowed = new Set(["x","y","x1","x2","y1","y2","r","rx","cx","cy","dx","dy","transform","width","height","d","text-anchor",
  "fill","stroke","stroke-width","stroke-linecap","stroke-linejoin","stroke-dasharray","fill-opacity","stroke-opacity",
  "font-size","font-weight","offset","stop-color","stop-opacity","id"]);

function color(source: Element, value: string) {
  const token = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  const result = token ? getComputedStyle(source).getPropertyValue(token).trim() : value;
  return /^(#[0-9a-f]{3,8}|rgba?\([\d.,%\s/]+\)|transparent|none|url\(#[\w-]+\))$/i.test(result) ? result : "currentColor";
}

/** Recreate only inert chart primitives. No portal, hover, page HTML, links,
 * CSS, event attributes, or database identifiers are copied into a download. */
function copyShape(node:Element): SVGElement | null {
  if (!tags.has(node.localName)) return null;
  const shape = document.createElementNS(ns,node.localName) as SVGElement;
  for (const {name,value} of Array.from(node.attributes)) {
    if (!allowed.has(name)) continue;
    shape.setAttribute(name,["fill","stroke","stop-color"].includes(name) ? color(node,value) : value);
  }
  if (node.localName==="text") shape.textContent=node.textContent;
  else for (const child of Array.from(node.children)) {
    const copy = copyShape(child);
    if (copy) shape.appendChild(copy);
  }
  return shape;
}

export function chartXml(root: HTMLElement, background:boolean) {
  const source = root.querySelector<SVGSVGElement>("svg.db-chart-svg");
  if (!source) throw new Error("Chart not ready.");
  const width=source.viewBox.baseVal.width;
  const height=source.viewBox.baseVal.height;
  const svg = document.createElementNS(ns,"svg");
  const plot = document.createElementNS(ns,"g");
  const pad = 25;
  plot.setAttribute("transform",`translate(${pad} ${pad})`);
  for (const child of Array.from(source.children)) {
    const copy=copyShape(child);
    if (copy) plot.appendChild(copy);
  }
  const label = document.createElementNS(ns,"g");
  const keys = root.querySelectorAll<HTMLElement>(".db-chart-legend button[aria-pressed=true]");
  let x=pad, y=pad+height+25;
  for (const key of keys) {
    const text = key.getAttribute("aria-label");
    const swatch=key.querySelector("i");
    if (!text || !swatch) continue;
    const space=Math.min(width,Math.ceil(key.getBoundingClientRect().width)+20);
    if (x + space > width + pad) {x=pad;y+=25;}
    const dot=document.createElementNS(ns,"rect");
    dot.setAttribute("width","10"); dot.setAttribute("height","10"); dot.setAttribute("rx","3");
    dot.setAttribute("x",String(x)); dot.setAttribute("y",String(y-9));
    dot.setAttribute("fill",color(swatch,getComputedStyle(swatch).backgroundColor));
    const name=document.createElementNS(ns,"text");
    name.setAttribute("x",String(x+16)); name.setAttribute("y",String(y));
    name.setAttribute("fill",color(source,"var(--fg)"));
    name.textContent=text.length>25 ? Array.from(text).slice(0,24).join("")+"…" : text;
    label.append(dot,name);x+=space;
  }
  const w=width+pad*2,h=(keys.length?y+2:pad+height)+pad;
  svg.setAttribute("viewBox",`0 0 ${w} ${h}`);
  svg.setAttribute("width",String(w));svg.setAttribute("height",String(h));
  svg.setAttribute("font-family","-apple-system, BlinkMacSystemFont, Arial, sans-serif");
  svg.setAttribute("font-size","12");
  if (background) {
    const bg=document.createElementNS(ns,"rect");
    bg.setAttribute("width","100%");bg.setAttribute("height","100%");
    bg.setAttribute("fill",color(source,"var(--bg)"));
    svg.appendChild(bg);
  }
  svg.append(plot,label);
  const xml=new XMLSerializer().serializeToString(svg);
  if (!isSvgSafe(xml)) throw new Error("Unable to produce a self-contained image.");
  return xml;
}

export function svgBlob(xml:string) {
  return new Blob([xml],{type:"image/svg+xml;charset=utf-8"});
}

export async function pngBlob(xml:string) {
  const url=URL.createObjectURL(svgBlob(xml));
  const img=new Image();
  try {
    img.src=url;
    await img.decode();
    const {naturalWidth:w,naturalHeight:h}=img;
    const canvas=document.createElement("canvas");
    let ratio=Math.min(2,Math.sqrt(20_000_000/(w*h)),15000/w,15000/h);
    for (let attempt=0;attempt<4;attempt++) {
      canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio));
      const ctx=canvas.getContext("2d");
      if (!ctx) break;
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const file=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
      if (!file) break;
      if (file.size<=940_000 || !isTauri()) return file;
      ratio *= .7;
    }
    throw new Error("Reduce the number of chart groups.");
  } finally {URL.revokeObjectURL(url);}
}

export async function saveChart(blob:Blob, kind:"svg"|"png", title:string, databaseId:string, viewId:string) {
  if (isTauri() && /^(Mac|Win)/i.test(navigator.platform)) {
    const form=new FormData();
    form.set("chart",blob,"chart."+kind);
    const result=await stageChartImageAction(databaseId,viewId,kind,form);
    if ("error" in result || !/^[a-f0-9]{64}$/.test(result.token)) throw new Error("Chart not ready.");
    window.location.assign("/_latent/download-agent-file/" + result.token);
    return;
  }
  const name=Array.from(title.replace(/[^\p{L}\p{N}_ -]/gu,"").trim()).slice(0,40).join("");
  const anchor=document.createElement("a");
  anchor.download=`Chart-${name || "Jarvis"}.${kind}`;
  anchor.href=URL.createObjectURL(blob);
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(anchor.href),30_000);
}
