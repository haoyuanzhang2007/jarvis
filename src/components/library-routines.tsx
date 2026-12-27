"use client";

import {useState,useTransition} from "react";
import {ChevronDown,History,Repeat2} from "lucide-react";
import {toast} from "sonner";
import {useRouter} from "next/navigation";
import {desktopLabel} from "@/lib/desktop-locale";
import {TRIGGER_WAKE} from "@/lib/agent-trigger";
import {safeAction} from "@/lib/actions-client";
import {openChatTab} from "@/lib/chat-location";
import type {RoutineRow} from "@/server/agent/routines";
import {setRoutineEnabledAction} from "@/server/actions/custom-agents";
import {useCustomAgents} from "./custom-agents-context";
import {Switch} from "./ui/switch";
import {Popover,PopoverContent,PopoverTrigger} from "./ui/popover";

export function NewRoutine({locale}:{locale:string}){
 const {schedule,agents}=useCustomAgents();
 const [open,toggle]=useState(false);
 const label=(s:string)=>desktopLabel(locale,s);
 const add=()=>schedule?.();
 if(!schedule)return null;
 if(!agents.length)return <button className="meeting-new focus-ring" onClick={add}>{label("New routine")}</button>;
 return <div className="library-new">
   <button className="focus-ring" onClick={add}>{label("New routine")}</button>
   <Popover open={open} onOpenChange={toggle}>
     <PopoverTrigger asChild><button className="focus-ring" aria-label={label("Schedule an existing agent")}><ChevronDown/></button></PopoverTrigger>
     <PopoverContent className="side-picker" align="end" aria-label={label("Schedule an existing agent")}>
       <div className="side-picker-list">
         <p>{label("Schedule an existing agent")}</p>
         {agents.map(a=><button key={a.id} className="focus-ring" onClick={()=>{toggle(false);schedule(a.id)}}>
           <span aria-hidden>{a.icon}</span><span className="truncate">{a.name}</span>
         </button>)}
       </div>
     </PopoverContent>
   </Popover>
 </div>;
}

export function RoutineTable({rows,query,locale,workspaceId}:{rows:RoutineRow[];query:string;locale:string;workspaceId:string}){
 const {schedule}=useCustomAgents();
 const [pending,start]=useTransition();
 const router=useRouter();
 const label=(text:string)=>desktopLabel(locale,text);
 function change(item:RoutineRow,enabled:boolean){
   if(pending)return;
   start(async()=>{
     const reply=await safeAction(()=>setRoutineEnabledAction(workspaceId,item.agentId,item.id,item.version,enabled),{retries:0,locale});
     if(!reply.ok)toast.error(reply.error);
     else if("error" in reply.value){toast.error(label(reply.value.error));router.refresh()}
     else window.dispatchEvent(new Event(TRIGGER_WAKE));
   });
 }
 const needle=query.normalize("NFKC").trim().toLowerCase();
 const visible=rows.filter(row=>[row.name,row.task,row.frequency,row.schedule.zone]
    .join(" ").normalize("NFKC").toLowerCase().includes(needle));
 if(!visible.length)return <div className="routine-empty">
   <Repeat2/>
   <p>{label(needle?"No results":"Your routines will appear here")}</p>
   {!needle&&schedule&&<button className="meeting-new focus-ring" onClick={()=>schedule()}>{label("Schedule a task")}</button>}
 </div>;
 return <div className="routine-index">
   <div className="routine-line routine-heading">
     <span>{label("Routine")}</span><span>{label("Schedule")}</span>
     <span>{label("Next run")}</span><span>{label("Enabled")}</span><span/>
   </div>
   {visible.map(item=>{
     const thread=item.latest?.threadId;
     const when=item.nextLabel;
     const open=()=>schedule?.(item.agentId,item.id);
     return <div key={item.id} className="routine-line">
       <button className="routine-title focus-ring" onClick={open} title={item.task}>
         <span aria-hidden>{item.icon}</span>
         <span><b className="truncate">{item.name}</b><small className="truncate">{item.task}</small></span>
       </button>
       <button className="focus-ring" onClick={open}>
          <b className="truncate">{item.frequency}</b><small className="truncate">{item.schedule.zone}</small>
       </button>
       <span className="truncate" title={when||undefined}>{when||label("Paused")}</span>
       <Switch size="sm" checked={item.enabled} disabled={pending} aria-label={label("Enable routine")+" · "+item.name}
         onCheckedChange={enabled=>change(item,enabled)}/>
       {thread&&<button className="shell-icon focus-ring" aria-label={label("Open latest run")} title={label("Open latest run")} onClick={()=>openChatTab(thread,true)}><History/></button>}
     </div>;
   })}
   <p>{label("Enabled triggers use your Codex allowance while this workspace is open. Missed tasks expire after one hour.")}</p>
 </div>;
}
