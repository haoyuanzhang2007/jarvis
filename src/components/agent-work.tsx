"use client";

import {useEffect,useRef} from "react";
import {useRouter} from "next/navigation";
import {toast} from "sonner";
import {announceNotice} from "./desktop-notices";
import {openChatTab} from "@/lib/chat-location";
import {TRIGGER_CHANGED,TRIGGER_WAKE,type TriggerUpdate} from "@/lib/agent-trigger";
import {flushLivePages,syncAgentPages} from "@/lib/live-pages";
import {notifyRowChanges,watchRowChanges} from "@/lib/row-sync";
import {watchDiscussions} from "@/lib/discussion-updates";
import {useCustomAgents} from "./custom-agents-context";

export const taskRequest=(workspaceId:string,action:"check"|"run"|"stop",id?:string)=>
 fetch("/api/chat/agent-tasks",{
  method:"POST",credentials:"same-origin",cache:"no-store",
  headers:{"x-latent-agent-task":"1","Content-Type":"application/json"},
  body:JSON.stringify({workspaceId,action,id})
 });
async function consume(response:Response,receive:(frame:TriggerUpdate)=>void){
 if(response.status===204)return;
 const reader=response.body?.getReader();
 if(!reader||!response.ok)throw new Error("Task unavailable");
 try{
   const decoder=new TextDecoder();
   let retained="";
   for(;;){
     const {value,done}=await reader.read();
     retained+=done?decoder.decode():decoder.decode(value,{stream:true});
     const lines=retained.split("\n");
     retained=lines.pop()!;
     for(const line of lines)if(line)receive(JSON.parse(line));
     if(done)break;
   }
 }finally{reader.releaseLock()}
}

/** This component is not loaded until an owner enables a trigger. Keep all
 * workspace writes in the existing guarded agent and flush local drafts first. */
export function AgentWork({workspaceId,locale}:{workspaceId:string;locale:string}){
 const {agents}=useCustomAgents();
 const agentList=useRef(agents);
 useEffect(()=>{agentList.current=agents},[agents]);
 const router=useRouter();
 const zh=locale.startsWith("zh");
 useEffect(()=>{
   let disposed=false;
   let busy=false;
   let requested=false;
   let timer=0;
   const update=()=>window.dispatchEvent(new Event(TRIGGER_CHANGED));
   const displayId="agent-run-"+workspaceId;
   const requestNext=(wait:number)=>{
      if(disposed)return;
      clearTimeout(timer);
      timer=window.setTimeout(()=>void check(),wait);
   };
   async function check(){
     if(busy||disposed)return;
     busy=true;requested=false;
     let interval=25000;
     let received=false;
     let current:Extract<TriggerUpdate,{type:"started"}>|undefined;
     try{
       const response=await taskRequest(workspaceId,"check");
       if(!response.ok||disposed)return;
       const pending=await response.json();
       if(!pending.ready||disposed||!await flushLivePages()||disposed)return;
       const draw=(model?:string)=>{
         const job=current;
         if(!job)return;
         const agent=agentList.current.find(a=>a.id===job.agentId);
         toast.loading((agent?.name||"Jarvis")+(zh?" 正在处理":" is working"),{
           id:displayId,duration:Infinity,description:model,
           action:{label:zh?"停止":"Stop",onClick:()=>void taskRequest(workspaceId,"stop",job.id).catch(()=>{})}
         });
       };
       const run=await taskRequest(workspaceId,"run");
       if(!run.ok)return;
       await consume(run,event=>{
         if(disposed)return;
         if(event.type==="started"){current=event;draw();update()}
         if(event.type==="model")draw(event.label);
         if(event.type==="finished"){
           received=true;
           const agent=agentList.current.find(a=>a.id===event.agentId);
           const label=event.state==="completed"?(zh?"任务已完成":"Task complete"):event.state==="failed"?
            (zh?"任务未完成":"Task incomplete"):(zh?"已停止":"Stopped");
           const title=(agent?.name||"Jarvis")+" · "+label;
           const view=()=>openChatTab(event.threadId,true);
           if(announceNotice({workspaceId,kind:"agent",label:title,view}))toast.dismiss(displayId);
           else toast.message(title,{
              id:displayId,duration:6500,action:{label:zh?"查看":"View",onClick:view}
           });
           if(event.pages.length){
             notifyRowChanges(event.pages);
             void syncAgentPages(event.pages).then(ok=>{
               if(!ok)toast.message(zh?"当前草稿已保留，请重新打开页面查看智能体的更改。":"Your draft is safe. Reopen the page to see the agent’s changes.");
             }).catch(()=>{});
           }
           update();
           router.refresh();
         }
       });
       interval=2200;
     }catch{
       interval=45000;
     }finally{
       if(current&&!received&&!disposed){
         toast.dismiss(displayId);
         update();
         router.refresh();
       }
       busy=false;
       requestNext(requested?600:interval);
     }
   }
   const wake=()=>{if(busy)requested=true;else requestNext(450)};
   // The write has already committed. Coalesce bursts (e.g. board drops)
   // instead of polling for each keystroke. A slow clock remains for timers.
   const stopRows=watchRowChanges((ids,remote)=>{if(ids.length&&!remote)wake()});
   const stopComments=watchDiscussions((_id,remote)=>{if(!remote)wake()});
   window.addEventListener(TRIGGER_WAKE,wake);
   window.addEventListener("focus",wake);
   requestNext(1100);
   return ()=>{
     disposed=true;stopRows();stopComments();
     toast.dismiss(displayId);
     clearTimeout(timer);
     window.removeEventListener(TRIGGER_WAKE,wake);
     window.removeEventListener("focus",wake);
   };
 },[workspaceId,router,zh]);
 return null;
}
