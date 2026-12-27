import {Prisma,type AgentTrigger} from "@prisma/client";
import {z} from "zod";
import {
 isDatabaseEvent,MAX_TRIGGERS,MAX_TRIGGER_INSTRUCTION,nextAgentTime,periods,
 triggerKinds,validTrigger,validZone,type TriggerDraft,
} from "@/lib/agent-trigger";
import {check,type Actor,type Tx} from "./common";

const token=z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/);
const schedule=z.object({
 frequency:z.enum(periods),
 time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
 zone:z.string().max(80).refine(validZone),
 weekday:z.number().int().min(0).max(6),
 day:z.number().int().min(1).max(31),
 month:z.number().int().min(1).max(12)
}).strict();
const trigger=z.object({
 id:token.optional(),
 kind:z.enum(triggerKinds),enabled:z.boolean(),
 pageId:token.nullable(),propertyId:token.nullable(),schedule:schedule.nullable(),
 instruction:z.string().trim().min(1).max(MAX_TRIGGER_INSTRUCTION).refine(s=>!s.includes("\0"))
}).strict().refine(validTrigger);
export const triggerList=z.array(trigger).max(MAX_TRIGGERS).refine(items=>{
 const saved=items.flatMap(item=>item.id?[item.id]:[]);
 return new Set(saved).size===saved.length;
});

export function triggerDraft(row:AgentTrigger){
 const {id,kind,enabled,instruction,schedule,pageId,propertyId}=row;
 const result=trigger.safeParse({id,kind,enabled,instruction,schedule,pageId,propertyId});
 return result.success?result.data:null;
}

export function localAgentOwner({userId,workspaceId}:Actor){
 return {userId,workspaceId,member:{role:"OWNER" as const,
   workspace:{ownerId:userId,aiProvider:{is:{provider:"codex",enabled:true}}}
 }};
}

export async function checkTriggerSources(tx:Tx,actor:Actor,items:TriggerDraft[]){
 const sources=Array.from(new Set(items.flatMap(item=>item.pageId?[item.pageId]:[])));
 const properties=Array.from(new Set(items.flatMap(item=>item.propertyId?[item.propertyId]:[])));
 if(!sources.length)return;
 const visible={workspaceId:actor.workspaceId,deletedAt:null,isArchived:false};
 const pages=await tx.page.findMany({where:{...visible,id:{in:sources}},
  select:{id:true,type:true}});
 const fields=properties.length?await tx.property.findMany({where:{id:{in:properties},databasePage:visible},
   select:{id:true,databasePageId:true}}):[];
 for(const item of items){
  if(!item.pageId)continue;
  const found=pages.find(p=>p.id===item.pageId);
  check(found&&(!isDatabaseEvent(item.kind)||found.type==="DATABASE"),"Choose a source in this workspace.");
  if(item.propertyId)check(fields.some(f=>f.id===item.propertyId&&f.databasePageId===item.pageId),
   "Choose a property from this database.");
 }
}

/** A trigger ID is scoped to its owner and agent. Editing unrelated identity
 * fields must not move the next scheduled occurrence forward. */
export async function storeTriggers(tx:Tx,actor:Actor,agentId:string,drafts:TriggerDraft[],now:Date){
 const rows=await tx.agentTrigger.findMany({where:{agentId,agent:localAgentOwner(actor)}});
 const keep=new Set(drafts.flatMap(d=>d.id?[d.id]:[]));
 const old=new Map(rows.map(row=>[row.id,row]));
 for(const id of keep)check(old.has(id),"This trigger changed. Reopen agent settings.");
 await checkTriggerSources(tx,actor,drafts.filter(d=>d.enabled));
 const removed=rows.filter(row=>!keep.has(row.id));
 if(removed.length)await tx.agentTrigger.deleteMany({where:{agentId,id:{in:removed.map(r=>r.id)}}});
 for(const draft of drafts){
   const row=draft.id?old.get(draft.id):undefined;
   const previous=row && triggerDraft(row);
   if(previous&&JSON.stringify(previous)===JSON.stringify(draft))continue;
   const {kind,instruction,enabled,schedule,pageId,propertyId}=draft;
   if(!enabled && (pageId||propertyId) && (!previous||pageId!==previous.pageId||propertyId!==previous.propertyId||kind!==previous.kind)){
     await checkTriggerSources(tx,actor,[draft]);
   }
   const nextAt=enabled&&schedule?nextAgentTime(schedule,+now):null;
   check(!enabled||!schedule||nextAt,"Choose a valid local time.");
   const data={kind,instruction,pageId,propertyId,enabled,schedule:schedule??Prisma.DbNull,nextAt,
     updatedAt:new Date(Math.max(+now,(row?.updatedAt.getTime()??0)+1))};
   if(row)await tx.agentTrigger.update({where:{id:row.id,agentId},data});
   else await tx.agentTrigger.create({data:{...data,agentId}});
 }
}
