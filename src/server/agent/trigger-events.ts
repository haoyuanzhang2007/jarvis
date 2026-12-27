import {randomUUID} from "node:crypto";
import {prisma} from "@/lib/db";
import {localMode} from "@/lib/local-mode";
import type {Actor} from "./common";

export type WorkspaceEvent=
 |{kind:"comment";pageId:string;commentId:string;discussionId?:string}
 |{kind:"property";pageId:string;propertyId:string;also?:string[];rowIds:string[]}
 |{kind:"row-added"|"row-removed";pageId:string;rowIds:string[]}
 |{kind:"meeting";pageId:string;blockId:string};
export type RunEvent=WorkspaceEvent|{kind:"schedule";scheduledFor:string;pageId:string|null};

/** Called from owner actions only, after a successful mutation. Codex tools
 * intentionally never dispatch workspace triggers, to prevent recursive runs.
 * The event references workspace objects. It copies no text or file contents. */
export async function recordLocalEvent(actor:Actor,event:WorkspaceEvent) {
 try{
   if(!localMode()||!actor.workspaceId||!actor.userId)return false;
   return (await enqueueEvent(actor,event))>0;
 }catch{
   // Trigger failures never force the user to resubmit a completed edit.
   return false;
 }
}

export async function propertyEvent(actor:Actor,pageId:string,fields:string[],rowIds:string[]){
 if(!fields.length||!rowIds.length)return false;
 const [propertyId,...also]=new Set(fields);
 return recordLocalEvent(actor,{kind:"property",pageId,propertyId,also,rowIds:[...new Set(rowIds)]});
}

export async function enqueueEvent(actor:Actor,event:WorkspaceEvent){
 const {localAgentOwner,triggerDraft}=await import("./trigger-settings");
 const {fingerprint}=await import("./common");
 const rules=await prisma.agentTrigger.findMany({
  where:{agent:localAgentOwner(actor),enabled:true,kind:event.kind,
   ...(event.kind==="meeting"?{OR:[{pageId:event.pageId},{pageId:null}]}:{pageId:event.pageId}),
   ...(event.kind==="property"?{OR:[{propertyId:{in:[event.propertyId,...(event.also??[])]}},{propertyId:null}]}:{})},
  include:{agent:{select:{updatedAt:true}}}
 });
 // Avoid looking up the desktop session on every ordinary database edit.
 if(!rules.length)return 0;
 const {codexOwner}=await import("../codex/access");
 if(!await codexOwner(actor.workspaceId,actor.userId))return 0;
 // Identical events observed in more than one window get the same receipt.
 let key:string;
 if(event.kind==="meeting"){
   const {meetingRevision}=await import("./meeting");
   const page=await prisma.page.findFirst({where:{id:event.pageId,workspaceId:actor.workspaceId,isArchived:false,deletedAt:null},select:{content:true}});
   if(!page)return 0;
   const version=meetingRevision(page.content,event.blockId);
   if(!version)return 0;
   key=fingerprint([event.kind,event.pageId,event.blockId,version]);
 }else if(event.kind==="comment"){
   const post=await prisma.comment.findFirst({where:{id:event.commentId,pageId:event.pageId,authorId:actor.userId,
     page:{workspaceId:actor.workspaceId,isArchived:false,deletedAt:null}},select:{id:true,agent:true}});
   if(!post||post.agent)return 0;
   key="comment:"+event.commentId;
 }else if(event.kind==="row-added"){
   key=fingerprint([event.kind,event.pageId,event.rowIds]);
 }else key=randomUUID();
 const data=rules.flatMap(rule=>{
   if(!triggerDraft(rule))return [];
   return [{
    agentId:rule.agentId,triggerId:rule.id,occurrence:rule.id+":"+key,revision:rule.updatedAt,
    agentVersion:rule.agent.updatedAt,event:{...event}
   }];
 });
 if(!data.length)return 0;
 return (await prisma.agentExecution.createMany({data,skipDuplicates:true})).count;
}
