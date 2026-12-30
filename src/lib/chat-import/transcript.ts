import { withReferences } from "./references";
export type Unavailable = "image" | "table" | "file" | "content";
export type Turn={role:"user"|"assistant"|"text";body:string;id?:string;tableTitle?:string;unavailable?:Unavailable[]};
export type Conversation={title:string;turns:Turn[];missing:number;source?:string;timestamp?:number};
export const MAX_TURNS=5000;
export const MAX_CHARS=1_800_000;
// Encoded Chinese text and escaped code can exceed one page on the wire.
// This transport cap is independent of the per-page storage limit.
export const MAX_CHAT_TRANSFER_BYTES = 8 * 1024 * 1024;
export type ImportIssue="large"|"empty"|"format"|"archive"|"unsupported"|"private"|"unavailable"|"incomplete"|"denied"|"network";
export class ImportProblem extends Error{
  constructor(readonly issue:ImportIssue){super(issue)}
}
export const object=(v:unknown):Record<string,unknown>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};
export const line=(v:unknown)=>typeof v==="string"?v.replaceAll("\0","").trim():"";
export const titleOf=(title:unknown,turns:Turn[])=>(
  line(title)||turns.find(t=>t.role==="user"&&t.body)?.body.split("\n")[0].slice(0,90)||
  turns.find(t=>t.body)?.body.split("\n")[0].slice(0,90)||"ChatGPT"
).replace(/^[\s*#>]+/,"").replace(/\s+/g," ").trim().slice(0,190)||"ChatGPT";

export function shareURL(raw:string){
  const match=/^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\/share\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/?(?:[?#][^\s]*)?$/i.exec(raw.trim());
  return match?"https://chatgpt.com/share/"+match[1].toLowerCase():null;
}
export function validConversation(raw:unknown):Conversation{
  const c=object(raw);
  if(!Array.isArray(c.turns)||!c.turns.length)throw new ImportProblem("empty");
  if(c.turns.length>MAX_TURNS)throw new ImportProblem("large");
  const turns:Turn[]=[];
  let size=0;
  for(const item of c.turns){
    const {role,body,id,unavailable,tableTitle}=object(item);
    if(!["user","assistant","text"].includes(String(role))||typeof role!=="string"||typeof body!=="string")throw new ImportProblem("format");
    if(Array.isArray(unavailable)&&unavailable.length>MAX_TURNS)throw new ImportProblem("large");
    const missing=Array.isArray(unavailable)?unavailable.filter((v):v is Unavailable=>
      v==="image"||v==="file"||v==="table"||v==="content"):[];
    if(!body.trim()&&!missing.length)continue;
    size+=body.length+missing.length*16;
    if(size>MAX_CHARS)throw new ImportProblem("large");
    turns.push({role:role as Turn["role"],body:line(body),...missing.includes("table")&&line(tableTitle)?{tableTitle:line(tableTitle).slice(0,140)}:{},...missing.length?{unavailable:missing}:{},...typeof id==="string"?{id:id.slice(0,128)}:{}});
  }
  if(!turns.length)throw new ImportProblem("empty");
  const source=shareURL(line(c.source));
  return {title:titleOf(c.title,turns),turns,missing:typeof c.missing==="number"?Math.max(0,Math.round(c.missing)):0,
    ...source?{source}:{},...typeof c.timestamp==="number"&&Number.isFinite(c.timestamp)?{timestamp:c.timestamp}:{}};
}

// Keep a single visible branch in export order. The current node may itself
// be a tool response. Its ancestors can still contain the visible exchange.
function ordered(c:Record<string,unknown>){
  if(Array.isArray(c.linear_conversation)&&c.linear_conversation.length)return c.linear_conversation;
  if(Array.isArray(c.messages))return c.messages;
  const graph=object(c.mapping);
  if(!Object.keys(graph).length)return [];
  const known=(key:string)=>!!key&&Object.prototype.hasOwnProperty.call(graph,key);
  let id=line(c.current_node);
  if(!known(id)){
    const all=Object.keys(graph);
    const parents=new Set(Object.values(graph).map(x=>line(object(x).parent)));
    const leaves=all.filter(id=>!parents.has(id));
    const time=(k:string)=>Number(object(object(graph[k]).message).create_time)||0;
    if(!parents.size||parents.size===1&&parents.has("")&&all.length>1)return Object.values(graph);
    if(!leaves.length)return [];
    id=leaves.reduce((a,b)=>time(a)>time(b)?a:b);
  }
  const path:unknown[]=[],visited=new Set<string>();
  while(known(id)){
    if(visited.has(id))return [];
    visited.add(id);path.push(graph[id]);
    id=line(object(graph[id]).parent);
  }
  return path.reverse();
}

const textKinds=new Set(["text","multimodal_text","input_text","output_text","markdown",""]);
function visibleText(value:unknown,counter:{missing:number},depth=0):string{
  if(depth>8)return "";
  if(typeof value==="string")return value;
  if(Array.isArray(value))return value.map(part=>visibleText(part,counter,depth+1)).filter(Boolean).join("\n");
  const data=object(value);
  if(data.is_hidden===true||data.is_reasoning===true||data.is_visually_hidden_from_conversation===true||data.channel&&data.channel!=="final")return "";
  const kind=line(data.content_type||data.type);
  if(kind==="code"&&typeof data.text==="string"){
    const language=line(data.language).replace(/[^\w.+#-]/g,"").slice(0,32);
    const fence="`".repeat(Math.max(3,...(data.text.match(/`+/g)?.slice(0,4000)??[]).map(m=>m.length+1)));
    return fence+language+"\n"+data.text+"\n"+fence;
  }
  if(!textKinds.has(kind)){
    if(/asset|audio|image|video|file|attachment|canvas|widget|interactive|drawing|app_view|artifact/i.test(kind))counter.missing++;
    return "";
  }
  if(Array.isArray(data.parts))return visibleText(data.parts,counter,depth+1);
  return line(data.text);
}

export function conversationFromJSON(value:unknown):Conversation|null{
  const data=object(value);
  const raw=ordered(data);
  const turns:Turn[]=[],counter={missing:0};
  const links={left:MAX_CHARS};
  for(const item of raw){
    const node=object(item);
    const m=object(node.message??node);
    const meta=object(m.metadata);
    const role=line(object(m.author).role||m.role);
    if((role!=="user"&&role!=="assistant")||meta.is_visually_hidden_from_conversation===true||meta.is_hidden===true||meta.is_user_system_message===true||
      m.recipient&&m.recipient!=="all"||m.channel&&m.channel!=="final"||meta.is_reasoning===true)continue;
    const before=counter.missing;
    if(Array.isArray(meta.attachments))counter.missing+=meta.attachments.length;
    const visible=visibleText(m.content??m.body,counter);
    const text=withReferences(visible,role==="assistant"?meta.content_references:null,links).replace(/\r\n?/g,"\n").trim();
    if(text)turns.push({role,body:text});
    else if(counter.missing>before)turns.push({role,body:"",unavailable:Array(counter.missing-before).fill("file")});
  }
  if(!turns.length)return null;
  return {title:titleOf(data.title,turns),turns,missing:counter.missing,timestamp:Number(data.update_time||data.create_time)||undefined};
}

const roles=/^\s{0,3}(?:#{1,6}\s*)?(?:\*{1,2})?(You said|You|Me|User|Human|你说|你說|你|我|我说|我說|用户|使用者|用戶|ChatGPT(?:\s*(?:said|說|说))?|Assistant|AI|助手|助理)(?:\*{1,2})?\s*([:：])?\s*(?:\*{1,2})?\s*(.*)$/i;
export function conversationFromText(input:string):Conversation{
  const text=input.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").trim();
  if(!text)throw new ImportProblem("empty");
  if(text.length>MAX_CHARS)throw new ImportProblem("large");
  if(/^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\/(?:c|g|share)\//i.test(text)&&!/\s/.test(text))throw new ImportProblem("private");
  let role:Turn["role"]|null=null,marker="";
  const turns:Turn[]=[];
  let buffer:string[]=[];
  const push=()=>{
    const body=buffer.join("\n").trim();
    if(body&&role)turns.push({role,body});
    buffer=[];
  };
  for(const raw of text.split("\n")){
    if(marker){
      if(raw.trim().startsWith(marker)&&/^[`~]+$/.test(raw.trim()))marker="";
      buffer.push(raw);continue;
    }
    marker=/^(`{3,}|~{3,})/.exec(raw.trimStart())?.[1]??"";
    const hit=marker?null:roles.exec(raw);
    if(hit&&(hit[2]||!hit[3].trim()&&hit[1].length>1)){
      push();role=/^(?:ChatGPT|Assistant|AI|助手|助理)/i.test(hit[1])?"assistant":"user";
      if(hit[3].trim()){
        marker=/^(`{3,}|~{3,})/.exec(hit[3].trimStart())?.[1]??"";
        buffer.push(hit[3]);
      }
      continue;
    }
    if(role&&/^(?:ChatGPT can make mistakes\. Check important info\.|ChatGPT 也可能会犯错。请核查重要信息。|Skip to content)$/i.test(raw.trim()))continue;
    buffer.push(raw);
  }
  push();
  if(!turns.length)turns.push({role:"text",body:text});
  return validConversation({title:titleOf("",turns),turns,missing:0});
}
