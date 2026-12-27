"use client";

import {useEffect,useState} from "react";
import {Archive,ArrowUpRight,Link2,MessageCircle} from "lucide-react";
import {searchChatHistoryAction,chatExcerptAction} from "@/server/actions/chat-history";
import {safeAction} from "@/lib/actions-client";
import {desktopLabel} from "@/lib/desktop-locale";
import type {QuickFindRow} from "./quick-find";
import {markdownToText} from "@/lib/markdown";
import {toast} from "sonner";

type ChatRow=QuickFindRow&{type:"CHAT";unread:boolean;archived:boolean};
type ChatResults={key:string;rows:ChatRow[];next:number|null};
export function useChatResults(workspaceId:string,open:boolean,query:string,locale:string,scope:import("@/lib/chat-location").ChatScope="all"){
 const key=JSON.stringify([workspaceId,query,scope]);
 const [cache,save]=useState<ChatResults>();
 const [more,setMore]=useState<{key:string;at:number}>();
 const [busy,setBusy]=useState(false);
 const offset=more?.key===key?more.at:0;
 useEffect(()=>{
   if(!open){setMore(undefined);save(undefined);setBusy(false);return}
   let live=true;
   setBusy(true);
   const timer=window.setTimeout(async()=>{
     const r=await safeAction(()=>searchChatHistoryAction(workspaceId,query.slice(0,240),offset,scope),{locale,retries:0});
     if(!live)return;
     setBusy(false);
     if(!r.ok||"error" in r.value){
       toast.error(!r.ok?r.error:"error" in r.value?r.value.error:desktopLabel(locale,"Try again"));
       save(prev=>({key,next:null,rows:prev?.key===key?prev.rows:[]}));
       return;
     }
     const {items,next}=r.value;
     const rows:ChatRow[]=items.map(hit=>({id:hit.id,title:hit.title,type:"CHAT",icon:null,snippet:"",
       updatedAt:new Date(hit.updatedAt).getTime(),unread:hit.unread,archived:hit.archived}));
     save(prev=>({key,next,rows:offset&&prev?.key===key?
       [...new Map([...prev.rows,...rows].map(r=>[r.id,r])).values()]:rows}));
   },offset||!query?0:145);
   return ()=>{live=false;window.clearTimeout(timer)};
 },[key,locale,open,query,workspaceId,offset,scope]);
 const value=cache?.key===key?cache:undefined;
 return {rows:value?.rows??[],busy:busy||!value,next:value?.next,
  load:()=>{if(value?.next&&!busy)setMore({key,at:value.next})}};
}

function date(row:QuickFindRow,locale:string) {
 return row.updatedAt?new Date(row.updatedAt).toLocaleDateString(locale,{month:"short",day:"numeric"}):"";
}
export function FinderChatRow({row,locale}:{row:QuickFindRow;locale:string}){
 const {unread,archived}=row as ChatRow;
 return <>
  <span className="finder-icon">{archived?<Archive/>:<MessageCircle/>}</span>
  <span className="truncate flex-1">{row.title||desktopLabel(locale,"New chat")}</span>
  {unread&&<i className="side-unread" aria-label={desktopLabel(locale,"Unread")}/>}
  <span className="finder-info">{date(row,locale)}</span>
 </>;
}

export function ChatPreview({workspaceId,row,term,locale,copy,open}:{
  workspaceId:string;row:QuickFindRow;term:string;locale:string;copy:()=>void;open:()=>void;
}){
 const [lines,set]=useState<{text:string;user:boolean}[]>();
 const label=(key:string)=>desktopLabel(locale,key);
 useEffect(()=>{
   let active=true;
   const handle=window.setTimeout(async()=>{
     const r=await safeAction(()=>chatExcerptAction(workspaceId,row.id,term.slice(0,240)),{locale,retries:0});
     if(active)set(r.ok&&"lines" in r.value?r.value.lines:[]);
   },155);
   return ()=>{active=false;window.clearTimeout(handle)};
 },[row.id,workspaceId,term,locale]);
 return <aside className="finder-preview finder-chat-preview" aria-label={label("Chat preview")}>
   <div className="finder-preview-actions">
    <button type="button" aria-label={label("Copy link")} onClick={copy}><Link2/></button>
    <button type="button" aria-label={label("Open in new tab")} onClick={open}><ArrowUpRight/></button>
   </div>
   <div className="finder-preview-scroll scrollbar-thin">
     <MessageCircle/>
     <h3>{row.title||label("New chat")}</h3>
     <span className="finder-info">{date(row,locale)}</span>
     <hr/>
     {!lines?<div className="finder-skeleton"><i/><i/><i/></div>:lines.map((line,i)=>
       <p key={i} data-question={line.user||undefined}>{line.user?line.text:markdownToText(line.text)}</p>)}
   </div>
 </aside>
}
