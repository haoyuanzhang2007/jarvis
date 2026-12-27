import { parsePageIcon, type PageIcon } from "./page-icon";
import { DEFAULT_CALLOUT_ICON } from "./callout-icons";
import { decodeSymbol, symbolLabel, SYMBOL_TONES } from "./page-visuals";
import { externalImageSrc } from "./external-image";

export function calloutIcon(raw:unknown):PageIcon{
  const icon=parsePageIcon(raw);
  if(raw===""||icon.kind!=="none")return icon;
  return {kind:"emoji",value:DEFAULT_CALLOUT_ICON};
}

export function calloutIconMarkdown(raw:unknown) {
  const icon=calloutIcon(raw);
  if(icon.kind==="image"){
    if(icon.value.startsWith("/api/files/"))return "![]("+icon.value+")";
    try{return "![](<"+new URL(icon.value).href.replace(/[<>]/g,encodeURIComponent)+">)";}catch{return "";}
  }
  if(icon.kind==="symbol")return symbolLabel(decodeSymbol(icon.value)!.name);
  return icon.value;
}

export function calloutIconHtml(raw:unknown,escape:(text:string)=>string) {
  const icon=calloutIcon(raw);
  if(icon.kind==="image")return '<img alt="" width="20" height="20" src="'+escape(externalImageSrc(icon.value))+'"/>';
  const symbol=decodeSymbol(icon.value);
  if(symbol)return '<span style="color:'+SYMBOL_TONES[symbol.tone]+'">'+escape(symbolLabel(symbol.name))+'</span>';
  return escape(icon.value);
}

export const CALLOUT_COLORS:Record<string,string>={
  gray:"var(--callout-neutral, var(--surface))",
  blue:"var(--tag-blue-bg)",green:"var(--tag-green-bg)",yellow:"var(--tag-yellow-bg)",
  red:"var(--tag-red-bg)",purple:"var(--tag-purple-bg)",orange:"var(--tag-orange-bg)",
  pink:"var(--tag-pink-bg)",brown:"var(--tag-brown-bg)",
};
export function calloutBackground(value:unknown) {
  const key=String(value);
  return Object.hasOwn(CALLOUT_COLORS,key)?CALLOUT_COLORS[key]:CALLOUT_COLORS.gray;
}
