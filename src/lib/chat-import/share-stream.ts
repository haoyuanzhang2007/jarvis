import {withReferences} from "./references";
import {conversationFromJSON,ImportProblem,line,MAX_CHARS,MAX_TURNS,object,titleOf,validConversation,type Conversation,type Turn,type Unavailable} from "./transcript";

// Public share pages virtualize long transcripts. Their display rows include
// the complete visible messages, even when most <li>s are only spacers. Never
// walk arbitrary page state, action labels, reasoning summaries or file URLs.
export function displayRows(raw: unknown, title: string,
  onAttachment?: (file:Record<string,unknown>,turn:number,slot:number)=>void): Conversation {
  const { rows, streaming } = object(raw);
  if (streaming) throw new ImportProblem("incomplete");
  if (!Array.isArray(rows) || !rows.length) throw new ImportProblem("unavailable");
  if (rows.length > MAX_TURNS) throw new ImportProblem("large");
  const turns: Turn[] = [];
  const budget = { left: MAX_CHARS };
  let missing = 0;
  for (const entry of rows) {
    const row = object(entry), frame = object(row.frame), source = object(row.source);
    const { role } = frame;
    if ([row, frame, source, object(frame.metadata), object(source.metadata)].some(item =>
      item.isHidden || item.is_hidden || item.isReasoning || item.is_reasoning ||
      item.isVisuallyHiddenFromConversation || item.is_visually_hidden_from_conversation ||
      item.is_user_system_message || item.isUserSystemMessage ||
      (item.channel && item.channel !== "final") || (item.recipient && item.recipient !== "all")
    )) continue;
    if (!role) throw new ImportProblem("incomplete");
    if (role !== "assistant" && role !== "user") continue;
    if (frame.isStreaming || (source.status && source.status !== "complete")) {
      throw new ImportProblem("incomplete");
    }
    // Only the visible kind is portable. Never serialize file identifiers,
    // signed URLs or arbitrary metadata, even for attachment-only turns.
    const unavailable: Unavailable[] = [];
    let tableTitle="";
    for (const files of [frame.attachments, frame.fileAttachments, frame.publicPythonFiles]) {
      if (!Array.isArray(files)) continue;
      for (const item of files) {
        const file = object(item);
        if (file.isHidden || file.is_hidden || file.isReasoning || file.is_reasoning) continue;
        const kind = file.kind;
        if(kind==="table" && !tableTitle)tableTitle=line(file.name).slice(0,140);
        onAttachment?.(file,turns.length,unavailable.length);
        unavailable.push(kind === "image" || kind === "table" ? kind : "file");
      }
    }
    const rawText = role === "user" ? frame.text : source.markdown;
    if (typeof rawText !== "string" && !unavailable.length) throw new ImportProblem("incomplete");
    const text = line(rawText);
    const refs = role === "assistant" && Array.isArray(source.references)
      ? source.references.slice(0, 4096).map(object).filter(ref => !ref.isHidden && !ref.isReasoning)
        .map(ref => ref.data ?? ref)
      : null;
    const cell = role==="user" ? line(frame.entityTarget).slice(0,256) : "";
    const prose = withReferences(text, refs, budget).replace(/\r\n?/g, "\n").trim();
    const body = cell ? "> " + cell.replace(/[\r\n]+/g," ") + "\n\n" + prose : prose;
    if (!body && !unavailable.length) unavailable.push("content");
    missing += unavailable.length;
    turns.push({ role, body, ...(tableTitle?{tableTitle}:{}), ...(unavailable.length ? { unavailable } : {}) });
  }
  return validConversation({ title: titleOf(title, turns), turns, missing });
}

/** Read a double-quoted JSON value inside an HTML script as data. Never
 * evaluate scripts, call page functions or hydrate arbitrary constructors. */
export function jsonValue(source:string,index:number){
  const start=source.slice(index).search(/\S/);
  if(start<0)return;
  const begin=index+start;
  if(!['"','[','{'].includes(source[begin]))return;
  let depth=0,quoted=false;
  for(let i=begin;i<source.length;i++){
    const ch=source[i];
    if(quoted&&ch==="\\"){i++;continue}
    if(ch==='"')quoted=!quoted;
    else if(!quoted){
      if(ch==="{"||ch==="[")depth++;
      else if(ch==="}"||ch==="]")depth--;
      if(depth>256)throw new ImportProblem("format");
    }
    if(!quoted&&depth===0){
      try{return JSON.parse(source.slice(begin,i+1)) as unknown}catch{return}
    }
  }
}

const looksLikeThread=(c:Record<string,unknown>)=>!!c.mapping||Array.isArray(c.linear_conversation)||Array.isArray(c.messages);

export const messageRecord=(raw:unknown)=>{
  const data=object(raw),msg=object(data.message??raw);
  return ("role" in msg || "author" in msg) && ("content" in msg || "body" in msg);
};

// A recognizable export with no transferable text must not fall through to
// importing its raw JSON, which can contain hidden messages and metadata.
export function isChatExport(raw:unknown, depth=0):boolean {
  if(!raw||depth>9)return false;
  if(Array.isArray(raw))return raw.some(value=>isChatExport(value,depth+1));
  const data=object(raw);
  if(looksLikeThread(data)||messageRecord(data)||Array.isArray(data.conversations))return true;
  return ["conversation","serverResponse","data","props","pageProps","sharedConversation","loaderData"]
    .some(key=>Object.hasOwn(data,key)&&isChatExport(data[key],depth+1));
}

/** Next-data and saved HTML exports, restricted to known data containers. */
export function findThreads(raw:unknown,depth=0):Conversation[]{
  if(!raw||depth>9)return [];
  const data=object(raw);
  if(looksLikeThread(data)){
    const c=conversationFromJSON(raw);
    return c?[c]:[];
  }
  if(Array.isArray(raw)){
    if(raw.length&&messageRecord(raw[0]))return findThreads({messages:raw},depth+1);
    return raw.flatMap(item=>findThreads(item,depth+1));
  }
  for(const name of ["conversations","conversation","serverResponse","data","props","pageProps","sharedConversation","loaderData",...Object.keys(data).filter(k=>k.startsWith("routes/")&&k.includes("share"))]){
    if(!Object.hasOwn(data,name))continue;
    const found=findThreads(data[name],depth+1);
    if(found.length)return found;
  }
  return [];
}

// React Router uses positional records with _<offset> property names.
// Decode just the conversation subtree. Entirely unrelated loader data,
// streamed code, feature flags and UI configuration are never evaluated.
function fromRecords(records:unknown[]):Conversation|null{
  if(records.length>600_000)throw new ImportProblem("large");
  const key=(name:string)=>/^_\d+$/.test(name)?records[Number(name.slice(1))]:name;
  const seen=new Set<number>();
  const selected=new Set(["mapping","linear_conversation","messages","current_node","title","update_time","create_time",
    "author","role","message","parent","content","metadata","parts","recipient","channel","content_type","type","text","language",
    "matched_text","content_references","items","url","is_hidden","is_visually_hidden_from_conversation","is_user_system_message","is_reasoning","attachments"]);
  let budget=160_000,chars=0;
  function load(v:unknown,level:number,all=false):unknown{
    if(level>40||--budget<0)throw new ImportProblem("large");
    if(typeof v!=="number")return typeof v==="string"||typeof v==="boolean"?v:null;
    if(v<0||!Number.isSafeInteger(v)||v>=records.length||seen.has(v))return null;
    const val=records[v];
    if(typeof val==="string"){
      chars+=val.length;
      if(chars>8_000_000)throw new ImportProblem("large");
      return val;
    }
    if(!val||typeof val!=="object")return val;
    seen.add(v);
    let resolved;
    if(Array.isArray(val))resolved=val.map(entry=>load(entry,level+1));
    else{
      const result:Record<string,unknown>=Object.create(null);
      for(const [field,raw] of Object.entries(val)){
        const name=key(field);
        if(typeof name==="string"&&(selected.has(name)||all&&/^[\w-]{1,128}$/.test(name)))result[name]=load(raw,level+1,name==="mapping");
      }
      resolved=result;
    }
    seen.delete(v);
    return resolved;
  }
  for(let index=0;index<records.length;index++){
    if(Object.keys(object(records[index])).some(k=>["mapping","linear_conversation"].includes(String(key(k))))){
      const c=conversationFromJSON(load(index,0));
      if(c)return c;
    }
  }
  return null;
}

export function fromEmbeddedScripts(scripts:string[]):Conversation[]{
  const parts:string[]=[];
  for(const script of scripts){
    for(const match of script.matchAll(/(?:\bstreamController\.enqueue\s*\(|\b(?:jsonData|conversations|chatData|__NEXT_DATA__)\s*=)\s*/g)){
      const data=jsonValue(script,match.index!+match[0].length);
      if(typeof data==="string")parts.push(data);
      else if(data){const found=findThreads(data);if(found.length)return found}
    }
  }
  const records:unknown[]=[];
  for(const raw of parts.join("").split("\n")){
    const payload=raw.replace(/^P\d+:/,"").trim();
    if(!payload.startsWith("["))continue;
    let values:unknown;
    try{values=JSON.parse(payload)}catch{continue}
    if(!Array.isArray(values))continue;
    const local=fromRecords(values);
    if(local)return [local];
    for(const value of values)records.push(value);
  }
  const c=fromRecords(records);
  return c?[c]:[];
}
