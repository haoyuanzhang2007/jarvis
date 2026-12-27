/** Versioned, portable page atom. Only source and bounded, JSON-safe
 * control values travel with a page. No DOM or executable callback is saved. */
export const VISUAL = "interactiveVisual";
export const MAX_SOURCE = 160_000;
export const MAX_STATE = 16_384;
export type VisualKind="openui"|"html"|"svg"|"mermaid"|"database";
export const kinds:VisualKind[]=["openui","html","svg","mermaid","database"];
export type VisualState=Record<string,unknown>;
export type VisualSpec={
  version:1;
  kind:VisualKind;
  source:string;
  title:string;
  height:number|null;
  state:VisualState|null;
};
const validObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const skipKey=/^(?:__proto__|prototype|constructor|password|access_?token|secret)$/i;
export function cleanState(raw:unknown):VisualState|null{
  if(!validObject(raw))return null;
  let left=1024;
  function copy(item:unknown,depth=0):unknown{
    if(--left<0||depth>7)throw new RangeError();
    if(typeof item==="boolean"||item===null||typeof item==="number"&&Number.isFinite(item))return item;
    if(typeof item==="string"&&item.length<=4096)return item;
    if(Array.isArray(item))return item.map(x=>copy(x,depth+1));
    if(!validObject(item))throw new TypeError();
    const obj:VisualState={};
    for(const [k,v] of Object.entries(item)){
      if(!k||k.length>96||skipKey.test(k)||v===undefined)continue;
      obj[k]=copy(v,depth+1);
    }
    return obj;
  }
  try{
    const value=copy(raw) as VisualState;
    return Object.keys(value).length&&JSON.stringify(value).length<=MAX_STATE?value:null;
  }catch{return null}
}
export function makeVisual(kind:VisualKind,source="",title=""):VisualSpec{
  return {version:1,kind,source,title:title.replace(/[\n\r\0]/g," ").trim().slice(0,180),height:null,state:null};
}
export function parseVisual(value:unknown):VisualSpec|null{
  if(!validObject(value)||value.version!==1||typeof value.source!=="string"||value.source.length>MAX_SOURCE||value.source.includes("\0"))return null;
  const kind=kinds.find(k=>k===value.kind);
  if(!kind)return null;
  const visual=makeVisual(kind,value.source,typeof value.title==="string"?value.title:"");
  const h=value.height;
  if(typeof h==="number"&&Number.isFinite(h))visual.height=Math.min(1200,Math.max(100,Math.round(h)));
  visual.state=cleanState(value.state);
  return visual;
}
export function visualTitle(spec:VisualSpec,zh=false){
  if(spec.title)return spec.title;
  const fromSource=spec.kind==="openui"?spec.source.match(/\bTitle\(\s*"([^"\n]{1,96})"/)?.[1]:
    spec.source.match(/<(?:title|h1|h2)(?:\s[^>]*)?>([^<\n]{1,96})<\//i)?.[1];
  return fromSource?.trim()||({openui:zh?"交互图示":"Interactive visual",html:zh?"HTML 预览":"HTML preview",
    svg:zh?"矢量图":"SVG drawing",mermaid:zh?"关系图":"Diagram",database:zh?"数据库图表":"Database chart"})[spec.kind];
}
export const visualFenceNames:Record<VisualKind,string>={openui:"openui",html:"html-live",svg:"svg-live",mermaid:"mermaid-live",database:"database-live"};
/** Use a reserved fence for active blocks. An ordinary code example
 * stays code when imported. The chat viewer can explicitly preview it. */
export function readVisualFence(lang:string|null|undefined,source:string,caption?:string,preview=false):VisualSpec|null{
  const id=lang?.trim().toLowerCase();
  if(!id||!source.trim()||source.includes("\0"))return null;
  if(id==="latent-visual"){
    if(source.length>MAX_SOURCE*6+MAX_STATE*6+1024)return null;
    try{return parseVisual(JSON.parse(source))}catch{return null}
  }
  if(source.length>MAX_SOURCE)return null;
  const kind=kinds.find(k=>visualFenceNames[k]===id||preview&&k!=="database"&&k===id);
  if(kind)return makeVisual(kind,source,caption);
  return id==="openui-lang"?makeVisual("openui",source,caption):null;
}
export function visualMarkdown(attrs?:Record<string,unknown>|null):string{
  const value=parseVisual(attrs);
  if(!value)return "";
  const encoded=value.title||value.state||value.height||!value.source.trim();
  const source=encoded?JSON.stringify(value):value.source;
  let width=3;
  for(const match of source.matchAll(/^ *`+/gm))width=Math.max(width,match[0].trim().length+1);
  const fence="`".repeat(width);
  return fence+(encoded?"latent-visual":visualFenceNames[value.kind])+"\n"+source+"\n"+fence;
}
export function visualText(attrs?:Record<string,unknown>|null){
  const value=parseVisual(attrs);
  return value?visualTitle(value):"";
}
export function visualNode(value:VisualSpec){return {type:VISUAL,attrs:{...value}}}

/** A partially streamed binding must not freeze at the first digit or
 * an unclosed list. Adapted from AnswerUI's state-lines.ts (see notices). */
export function streamingSource(text:string,streaming:boolean) {
  if(!streaming)return text;
  const i=text.lastIndexOf("\n")+1;
  return /^\s*\$/.test(text.slice(i))?text.slice(0,i):text;
}

/** Only the local declarative subset is available. No data sources,
 * dynamic code, protocol records, network embeds or delegated actions. */
export function inspectOpenUI(text:string):"unsupported"|"complex"|undefined{
  if(text.length>48_000||text.split("\n").length>650)return "complex";
  if(/(?:__proto__|\bconstructor\b|\bprototype\b|\b(?:Query|Mutation|Image|HtmlView|YouTube|Script|SearchImage|MapView|Link)\s*\(|@(?:OpenUrl|Run|Tool|ToAssistant|CopyToClipboard|Navigate)\b|<\|[a-z_]+|url\s*\(|image-set\s*\(|@import\b|(?:https?|file|javascript|blob):|data:(?:image|text|application)\/|\\[0-9a-f]{2,6}\s)/i.test(text))return "unsupported";
  let depth=0,inString=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(inString){if(c==="\\")i++;else if(c==='"')inString=false}
    else if(c==='"')inString=true;
    else if("([{".includes(c)){if(++depth>44)return "complex"}
    else if(")]}".includes(c))depth=Math.max(depth-1,0);
  }
  if(/@(?:Range|Repeat|Flatten|Shuffle|Generate|Pad|Each|Map|Reduce|Split|Chunk|Join|Concat|Replace|Append|Prepend|Histogram|Bucket)\s*\(/i.test(text)||costlyProgram(text))return "complex";
}


const mathName:Record<string,string>={round:"Round",floor:"Floor",ceil:"Ceil",abs:"Abs",sqrt:"Sqrt",pow:"Pow",clamp:"Clamp"};
/** A common model slip is to spell a mathematical operation as JavaScript.
 * Correct only known calls outside strings. Keep the stored source verbatim. */
export function openUIProgram(raw:string){
  return raw.replace(/"(?:[^"\\]|\\.)*(?:"|$)|(?<![\w@$.])(?:Math\.)?(round|floor|ceil|abs|sqrt|pow|clamp)(?=\s*\()/gi,
    (match:string,name?:string)=>name?"@"+mathName[name.toLowerCase()]:match);
}

/** Bound reference expansion before parsing untrusted declarative content.
 * An innocuous-looking chain of shared definitions can otherwise create
 * exponentially many elements or intermediate values. */
function costlyProgram(content:string){
  const bindings=new Map<string,string[]>();
  let count=0;
  const source=content.replace(/"(?:[^"\\]|\\.)*(?:"|$)/g,'""');
  for(const match of source.matchAll(/^[ \t]*([A-Za-z_]\w*)[ \t]*=(?!=)([\s\S]*?)(?=^[ \t]*[A-Za-z_$]\w*[ \t]*=(?!=)|(?![\s\S]))/gm)){
    const deps=match[2].match(/(?<![\w@$.])[A-Za-z_]\w*/g)??[];
    count+=deps.length;
    if(count>5000)return true;
    bindings.set(match[1],deps);
  }
  const costs=new Map<string,number>(),path=new Set<string>();
  function cost(name:string):number{
    const memo=costs.get(name);
    if(memo!==undefined)return memo;
    const deps=bindings.get(name);
    if(!deps)return 1;
    if(path.has(name)||path.size>44)return 100_000;
    path.add(name);
    let size=1;
    for(const part of deps){size+=cost(part);if(size>12000)break}
    path.delete(name);
    costs.set(name,size);return size;
  }
  return Array.from(bindings.keys()).some(k=>cost(k)>12000);
}
