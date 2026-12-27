import type {PageTreeNode} from "@/server/queries/workspaces";

export type AssistantPage = { kind:"chat"|"agent";id:string } | {kind:"new"};
export const OPEN_CHAT_TAB = "latent:chat-tab";
export const FIND_CHATS = "latent:find-chats";
export const EDIT_AGENT = "latent:edit-agent";
const validId = /^[a-zA-Z0-9_-]{1,128}$/;

export function assistantView(page:AssistantPage) {
  return page.kind==="new"||!validId.test(page.id)?"":page.kind+"-"+page.id;
}
export function assistantPage(value:string|null):AssistantPage{
  if(value?.startsWith("chat-")&&validId.test(value.slice(5)))return {kind:"chat",id:value.slice(5)};
  if(value?.startsWith("agent-")&&validId.test(value.slice(6)))return {kind:"agent",id:value.slice(6)};
  return {kind:"new"};
}
export function assistantHref(prefix:string,page:AssistantPage){
 const v=assistantView(page);
 return prefix+"ai"+(v?"?v="+encodeURIComponent(v):"");
}
export function assistantTabId(page:AssistantPage){
 return "latent-ai-"+(assistantView(page)||"new");
}
export function openChatTab(threadId?:string,separate=false) {
 const page:AssistantPage=threadId?{kind:"chat",id:threadId}:{kind:"new"};
 window.dispatchEvent(new CustomEvent(OPEN_CHAT_TAB,{detail:{page,separate}}));
}
export function openAgentTab(id:string,separate=false){
 window.dispatchEvent(new CustomEvent(OPEN_CHAT_TAB,{detail:{page:{kind:"agent",id},separate}}));
}
export type ChatScope = "all" | "recent" | "archived" | "agents" | "pinned";
export function chatScope(value:unknown):ChatScope {
  return value==="recent"||value==="archived"||value==="agents"||value==="pinned"? value : "all";
}
export function findChats(scope:ChatScope="all"){window.dispatchEvent(new CustomEvent(FIND_CHATS,{detail:scope}))}
export function chatLink(slug:string,threadId:string){
 return new URL(assistantHref("/w/"+slug+"/",{kind:"chat",id:threadId}),window.location.origin).href;
}
/** Virtual entries exist only in the tab manager. Do not insert them into
 * page pickers, recent pages, the editor, permission checks or search. */
export function assistantTabs(pages:ReadonlyMap<string,PageTreeNode>,threads:readonly {id:string;title:string}[],
 agents:readonly {id:string;name:string}[],current:AssistantPage|null,name:string){
 const tabs=new Map(pages);
 function add(page:AssistantPage,title:string){
  const id=assistantTabId(page);
  if(!tabs.has(id))tabs.set(id,{id,parentId:null,teamspaceId:null,title:title||name,icon:null,
   isFavorite:false,position:0,type:"PAGE",assistant:page});
 }
 add({kind:"new"},name);
 for(const row of threads)add({kind:"chat",id:row.id},row.title);
 for(const row of agents)add({kind:"agent",id:row.id},row.name);
 if(current)add(current,name);
 return tabs;
}
