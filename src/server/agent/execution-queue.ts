import {Prisma} from "@prisma/client";
import {prisma} from "@/lib/db";
import {nextAgentTime,type TriggerDraft} from "@/lib/agent-trigger";
import {check,fingerprint,json,type Actor,type Tx} from "./common";
import {checkTriggerSources,localAgentOwner,triggerDraft} from "./trigger-settings";
import type {RunEvent} from "./trigger-events";

export const RUN_LIMIT=15*60_000;
const grace=60*60_000;
const whereOwner=(actor:Actor)=>({agent:localAgentOwner(actor)});
const lease=(actor:Actor)=>actor.workspaceId;

/** Every window can check the clock. An optimistic update of nextAt and
 * a unique occurrence key allow just one of them to enqueue each run. */
export async function queueScheduled(actor:Actor,now=new Date()){
 const due=await prisma.agentTrigger.findMany({
  where:{...whereOwner(actor),kind:"schedule",enabled:true,nextAt:{lte:now}},
  orderBy:{nextAt:"asc"},take:24,include:{agent:{select:{updatedAt:true}}}
 });
 let queued=0;
 for(const rule of due){
   const draft=triggerDraft(rule);
   const dueAt=rule.nextAt;
   if(!draft?.schedule||!dueAt)continue;
   const nextAt=nextAgentTime(draft.schedule,+now);
   if(!nextAt)continue;
   queued+=await prisma.$transaction(async tx=>{
     const moved=await tx.agentTrigger.updateMany({where:{
       id:rule.id,enabled:true,updatedAt:rule.updatedAt,nextAt:dueAt,...whereOwner(actor),
     },data:{nextAt,updatedAt:rule.updatedAt}});
     if(!moved.count)return 0;
     // Reopening a laptop must not replay an entire backlog of jobs.
     if(+now-+dueAt>grace)return 0;
     const result=await tx.agentExecution.createMany({data:[{
       agentId:rule.agentId,triggerId:rule.id,revision:rule.updatedAt,agentVersion:rule.agent.updatedAt,
       occurrence:rule.id+":"+dueAt.toISOString(),
       event:{kind:"schedule",scheduledFor:dueAt.toISOString(),pageId:rule.pageId}
     }],skipDuplicates:true});
     return result.count;
   });
 }
 return queued;
}

export async function readyForWork(actor:Actor,now=new Date()){
 await queueScheduled(actor,now);
 const live=await prisma.agentExecution.findUnique({
   where:{lease:lease(actor)},select:{id:true,startedAt:true,agent:{select:{userId:true,workspaceId:true}}}
 });
 if(live){
   if(live.agent.userId!==actor.userId||live.agent.workspaceId!==actor.workspaceId ||
      !live.startedAt||+now-+live.startedAt<RUN_LIMIT+60_000)return false;
   // The server may have stopped after an edit. Keep its receipt but never
   // replay its instruction. The next eligible item has its own occurrence.
   await prisma.agentExecution.updateMany({where:{id:live.id,lease:lease(actor),...whereOwner(actor)},
     data:{lease:null,state:"failed",failure:"interrupted",finishedAt:now}});
 }
 return !!await prisma.agentExecution.findFirst({where:{...whereOwner(actor),state:"waiting"},select:{id:true}});
}

async function checkEvent(tx:Tx,actor:Actor,draft:TriggerDraft,event:RunEvent,occurrence:string){
 check(draft.enabled && draft.kind===event.kind,"Trigger is no longer active.");
 check(draft.pageId===event.pageId||(event.kind==="meeting"&&!draft.pageId));
 await checkTriggerSources(tx,actor,[draft]);
 const workspaceId=actor.workspaceId;
 if(event.kind==="schedule")return;
 if(event.kind==="comment"){
   const source=await tx.comment.findFirst({where:{id:event.commentId,authorId:actor.userId,
     pageId:event.pageId,page:{workspaceId,deletedAt:null,isArchived:false}},select:{id:true,parentId:true,agent:true}});
   check(source&&!source.agent);
   // Read the relationship from the current page, never from a supplied event.
   event.discussionId=source.parentId??source.id;
 }else if(event.kind==="meeting"){
   const source=await tx.page.findFirst({where:{id:event.pageId,workspaceId,deletedAt:null,isArchived:false},
    select:{content:true}});
   const {meetingRevision}=await import("./meeting");
   const version=source&&meetingRevision(source.content,event.blockId);
   // A resumed recording may finish again while its first task is waiting.
   // Only act on the exact transcript which was marked complete.
   check(version && occurrence===draft.id+":"+fingerprint([event.kind,event.pageId,event.blockId,version]));
 }else{
   if(event.kind==="property"){
     const fields=[event.propertyId,...(event.also??[])];
     check(!draft.propertyId||fields.includes(draft.propertyId));
     check((await tx.property.count({where:{id:{in:fields},databasePageId:event.pageId}}))===fields.length);
   }
   check(event.rowIds.length&&event.rowIds.length<=1000);
   const count=await tx.page.count({where:{
    workspaceId,parentId:event.pageId,id:{in:event.rowIds},
    ...(event.kind==="row-removed"?{deletedAt:{not:null}}:{deletedAt:null,isArchived:false}),
   }});
   check(count===event.rowIds.length);
 }
}

export async function claimExecution(actor:Actor,now=new Date()){
 try{
  return await prisma.$transaction(async tx=>{
    if(await tx.agentExecution.findUnique({where:{lease:lease(actor)},select:{id:true}}))return null;
    const work=await tx.agentExecution.findFirst({where:{...whereOwner(actor),state:"waiting"},
      orderBy:[{createdAt:"asc"},{id:"asc"}],include:{trigger:true,agent:{select:{updatedAt:true,name:true}}}});
    if(!work)return null;
    const {trigger,id,agentId}=work;
    const draft=trigger&&triggerDraft(trigger);
    const event=work.event as RunEvent;
    try{
     check(draft&&trigger&&trigger.agentId===agentId&&+trigger.updatedAt===+work.revision&&
       +work.agentVersion===+work.agent.updatedAt&&+now-+work.createdAt<=grace);
     await checkEvent(tx,actor,draft,event,work.occurrence);
    }catch{
      await tx.agentExecution.updateMany({where:{id,state:"waiting"},
        data:{state:"skipped",failure:"unavailable",finishedAt:now}});
      return null;
    }
    const claimed=await tx.agentExecution.updateMany({where:{id,state:"waiting",...whereOwner(actor)},
      data:{state:"running",lease:lease(actor),startedAt:now}});
    if(!claimed.count)return null;
    const {workspaceId,userId}=actor;
    const title=(work.agent.name+" · "+draft.instruction.replace(/\s+/g," ")).slice(0,120);
    const thread=await tx.chatThread.create({data:{
      agentId,title,pageId:event.pageId,workspaceId,createdById:userId,
      execution:{connect:{id}},markers:{create:{userId,unread:true}},
    },select:{id:true}});
    return {id,agentId,threadId:thread.id,instruction:draft.instruction,event,version:work.agentVersion.toISOString()};
  });
 }catch(e){
   if(e instanceof Prisma.PrismaClientKnownRequestError&&e.code==="P2002")return null;
   throw e;
 }
}
export type ClaimedExecution=NonNullable<Awaited<ReturnType<typeof claimExecution>>>;
export async function isExecutionLive(actor:Actor,job:ClaimedExecution){
 return !!await prisma.agentExecution.findFirst({where:{
   id:job.id,threadId:job.threadId,lease:lease(actor),state:"running",agentId:job.agentId,
   agent:{...localAgentOwner(actor),updatedAt:new Date(job.version)},
   thread:{is:{agentId:job.agentId,createdById:actor.userId,workspaceId:actor.workspaceId}},
   trigger:{is:{enabled:true,agentId:job.agentId}}
 },select:{id:true}});
}
export async function cancelExecution(actor:Actor,id:string){
 const scope={id,agent:{workspaceId:actor.workspaceId,userId:actor.userId}};
 const dropped=await prisma.agentExecution.updateMany({where:{...scope,state:"waiting"},
  data:{state:"cancelled",finishedAt:new Date()}});
 if(dropped.count)return true;
 const requested=await prisma.agentExecution.updateMany({where:{...scope,lease:lease(actor),state:"running"},data:{state:"stopping"}});
 return !!requested.count;
}
export async function finishExecution(actor:Actor,job:ClaimedExecution,state:"completed"|"failed"|"cancelled",failure?:string){
 const key={id:job.id,agent:{workspaceId:actor.workspaceId,userId:actor.userId},lease:lease(actor)};
 await prisma.$transaction(async tx=>{
   const finishedAt=new Date();
   const result=await tx.agentExecution.updateMany({where:{...key,state:"running"},
     data:{lease:null,state,finishedAt,failure:failure??null}});
   if(!result.count)await tx.agentExecution.updateMany({where:{...key,state:"stopping"},
     data:{lease:null,state:"cancelled",finishedAt}});
   await tx.chatThread.updateMany({where:{id:job.threadId,workspaceId:actor.workspaceId,createdById:actor.userId},data:{updatedAt:finishedAt}});
 });
}
export function eventContext(event:RunEvent){
 // Bounded context, independent of database size. The complete source is
 // available with existing, owner-checked read tools.
 if("rowIds" in event)return json({...event,rowIds:event.rowIds.slice(0,100),totalRows:event.rowIds.length});
 return json(event);
}
