import {z} from "zod";
import {Prisma} from "@prisma/client";
import {prisma} from "@/lib/db";
import {AGENT_ICONS,MAX_AGENT_PAGES,MAX_AGENT_SKILLS,MAX_AGENT_INSTRUCTIONS,agentChoice,type AgentCard,type AgentSettings} from "@/lib/custom-agent";
import {triggerDraft,triggerList,storeTriggers} from "./trigger-settings";
import {check,type Actor} from "./common";

const id=z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/);
const label=(limit:number)=>z.string().trim().max(limit).refine(v=>!/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(v));
const ids=(limit:number)=>z.array(id).max(limit).refine(rows=>new Set(rows).size===rows.length);
export const agentEdit=z.object({
 triggers:triggerList.optional(),hasTriggers:z.boolean().optional(),useMemories:z.boolean().optional(),
 id:id.optional(),version:z.string().datetime().optional(),
 name:label(60).refine(s=>!!s),icon:z.enum(AGENT_ICONS),description:label(240),
 instructions:z.string().trim().min(1).max(MAX_AGENT_INSTRUCTIONS).refine(s=>!s.includes("\0")),
 pageIds:ids(MAX_AGENT_PAGES),skillIds:ids(MAX_AGENT_SKILLS),
 model:z.string().max(160).refine(s=>!!agentChoice(s)).nullable(),
}).strict().refine(s=>!!s.id===!!s.version);
const metadata={id:true,name:true,icon:true,description:true,model:true,updatedAt:true,
 _count:{select:{triggers:{where:{enabled:true}}}}} satisfies Prisma.CustomAgentSelect;
const fields={...metadata,useMemories:true,instructions:true,pageIds:true,skillIds:true,triggers:{orderBy:[{createdAt:"asc" as const},{id:"asc" as const}]}};
const actorKey=({workspaceId,userId}:Actor)=>({workspaceId,userId});
function owned(actor:Actor){
 return {...actorKey(actor),member:{role:"OWNER" as const,workspace:{ownerId:actor.userId}}};
}
function card(row:Prisma.CustomAgentGetPayload<{select:typeof metadata}>):AgentCard{
 return {id:row.id,name:row.name,icon:row.icon,description:row.description,
  model:typeof row.model==="string"&&agentChoice(row.model)?row.model:null,
  version:row.updatedAt.toISOString(),hasTriggers:row._count.triggers>0};
}
export async function agentCards(actor:Actor){
 return (await prisma.customAgent.findMany({where:owned(actor),select:metadata,
  orderBy:[{updatedAt:"desc"},{id:"asc"}]})).map(card);
}

export async function getCustomAgent(actor:Actor,agentId:string,threadId?:string):Promise<AgentSettings|null>{
 if(!id.safeParse(agentId).success)return null;
 const row=await prisma.customAgent.findFirst({
   where:{...owned(actor),id:agentId,...(threadId?{threads:{some:{id:threadId,workspaceId:actor.workspaceId,createdById:actor.userId}}}:{})},
   select:fields,
 });
 if(!row)return null;
 const triggers=row.triggers.map(triggerDraft);
 if(triggers.some(item=>item===null))return null;
 return {...card(row),useMemories:row.useMemories,pageIds:row.pageIds,skillIds:row.skillIds,instructions:row.instructions,
   triggers:triggers.filter(item=>item!==null)};
}

const stale="This agent changed in another window. Reopen its settings.";
export async function saveCustomAgent(actor:Actor,value:unknown){
 const parsed=agentEdit.safeParse(value);
 check(parsed.success,"Check the agent name, instructions, sources and model.");
 const {id,version,model,triggers,hasTriggers:ignored,...input}=parsed.data;
 void ignored;
 const active={workspaceId:actor.workspaceId,deletedAt:null,isArchived:false};
 return prisma.$transaction(async tx=>{
   const membership=await tx.workspaceMember.findFirst({
    where:{...actorKey(actor),role:"OWNER",workspace:{ownerId:actor.userId,aiProvider:{is:{provider:"codex",enabled:true}}}},
    select:{id:true},
   });
   check(membership,"Connect local Codex to manage agents.");
   if(input.pageIds.length){
     const n=await tx.page.count({where:{...active,id:{in:input.pageIds}}});
     check(n===input.pageIds.length,"Choose active pages in this workspace.");
   }
   if(input.skillIds.length){
     const n=await tx.agentSkill.count({where:{...actorKey(actor),enabled:true,pageId:{in:input.skillIds},page:{is:active}}});
     check(n===input.skillIds.length,"Choose enabled skills in this workspace.");
   }
   const data={...input,model:model??Prisma.DbNull};
   if(!id){
     const created=await tx.customAgent.create({data:{...actorKey(actor),...data},select:metadata});
     if(triggers?.length)await storeTriggers(tx,actor,created.id,triggers,new Date());
     return {...card(created),hasTriggers:!!triggers?.some(t=>t.enabled)};
   }
   const updatedAt=new Date(version!);
   const result=await tx.customAgent.updateMany({where:{id,...actorKey(actor),updatedAt},
     data:{...data,updatedAt:new Date(Math.max(Date.now(),+updatedAt+1))}});
   check(result.count===1,stale);
   if(triggers)await storeTriggers(tx,actor,id,triggers,new Date());
   // A queued instruction is bound to the exact version approved by its owner.
   await tx.agentExecution.updateMany({where:{agentId:id,state:"waiting"},
     data:{state:"cancelled",finishedAt:new Date()}});
   const row=await tx.customAgent.findFirst({where:{...actorKey(actor),id},select:metadata});
   check(row,stale);
   return card(row);
 });
}
export async function removeCustomAgent(actor:Actor,value:unknown){
 const target=z.object({id,version:z.string().datetime()}).strict().safeParse(value);
 check(target.success,"Choose a saved agent.");
 const result=await prisma.customAgent.deleteMany({where:{...owned(actor),id:target.data.id,updatedAt:new Date(target.data.version)}});
 check(result.count===1,stale);
}
