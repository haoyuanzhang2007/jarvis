import {periodNames,type AgentSchedule} from "@/lib/agent-trigger";
import {prisma} from "@/lib/db";
import {codexOwner} from "../codex/access";
import {check,type Actor} from "./common";
import {getCustomAgent,saveCustomAgent} from "./custom";
import {localAgentOwner,triggerDraft} from "./trigger-settings";

function frequency(schedule:AgentSchedule,locale:string){
 const {frequency,time,day,month,weekday}=schedule;
 const label=periodNames[frequency][locale.startsWith("zh")?1:0];
 const date=frequency==="weekly"?new Date(2023,0,1+weekday).toLocaleDateString(locale,{weekday:"short"}):
  frequency==="yearly"?new Date(2024,month-1,day).toLocaleDateString(locale,{month:"short",day:"numeric"}):
  frequency==="monthly"?day:"";
 return [label,date,time].filter(Boolean).join(" · ");
}

/** Limit Library to the current owner's schedules. Omit other triggers,
 * agent instructions and conversation contents from the page payload. */
export async function routineLibrary(actor:Actor,locale="en") {
 if(!await codexOwner(actor.workspaceId,actor.userId))return [];
 const rules=await prisma.agentTrigger.findMany({
   where:{kind:"schedule",agent:localAgentOwner(actor)},
   orderBy:[{createdAt:"desc"},{id:"asc"}],
   include:{
     agent:{select:{id:true,name:true,icon:true,updatedAt:true}},
     executions:{take:1,orderBy:[{createdAt:"desc"},{id:"desc"}],
       select:{state:true,threadId:true}},
   }
 });
 return rules.flatMap(row=>{
   const schedule=triggerDraft(row)?.schedule;
   if(!schedule)return [];
   return [{id:row.id,agentId:row.agentId,name:row.agent.name,icon:row.agent.icon,
     version:row.agent.updatedAt.toISOString(),enabled:row.enabled,schedule,
     // WebKit and Node insert different literals between dates and times.
     // Keep the initial server markup and the hydrated row identical.
     frequency:frequency(schedule,locale),nextLabel:row.nextAt?.toLocaleString(locale,{
       timeZone:schedule.zone,dateStyle:"medium",timeStyle:"short"
     })??null,
     task:row.instruction,next:row.nextAt?.getTime()??null,latest:row.executions[0]??null}];
 });
}
export type RoutineRow=Awaited<ReturnType<typeof routineLibrary>>[number];

/** Preserve all other rules and reject a stale window before saving. */
export async function setRoutineEnabled(actor:Actor,agentId:string,id:string,version:string,enabled:boolean){
 const agent=await getCustomAgent(actor,agentId);
 check(agent&&agent.version===version,"This agent changed. Open settings again.");
 const triggers=agent.triggers??[];
 const target=triggers.find(t=>t.id===id&&t.kind==="schedule");
 check(target&&typeof enabled==="boolean","This trigger changed. Reopen agent settings.");
 if(target.enabled===enabled)return;
 await saveCustomAgent(actor,{...agent,triggers:triggers.map(t=>t.id===id?{...t,enabled}:t)});
}
