"use server";

import {revalidatePath} from "next/cache";
import {codexOwner} from "@/server/codex/access";
import {getCustomAgent,removeCustomAgent,saveCustomAgent} from "@/server/agent/custom";
import {ToolError} from "@/server/agent/common";
import type {AgentEdit} from "@/lib/custom-agent";
const denied={error:"Only the local owner can manage agents."};
const failure=(error:unknown)=>({error:error instanceof ToolError?error.message:"Could not save agent settings."});
export async function readCustomAgentAction(workspaceId:string,id:string){
 const userId=await codexOwner(workspaceId);
 if(!userId)return denied;
 const settings=await getCustomAgent({workspaceId,userId},id);
 return settings?{settings}:{error:"Agent unavailable."};
}
export async function saveCustomAgentAction(workspaceId:string,input:AgentEdit){
 const userId=await codexOwner(workspaceId);
 if(!userId)return denied;
 try{
  const agent=await saveCustomAgent({workspaceId,userId},input);
  revalidatePath("/w","layout");
  return {agent};
 }catch(e){return failure(e)}
}
export async function deleteCustomAgentAction(workspaceId:string,id:string,version:string){
 const userId=await codexOwner(workspaceId);
 if(!userId)return denied;
 try{
  await removeCustomAgent({workspaceId,userId},{id,version});
  revalidatePath("/w","layout");
  return {ok:true};
 }catch(e){return failure(e)}
}

export async function agentChatsAction(workspaceId:string,id:string){
 const userId=await codexOwner(workspaceId);
 if(!userId||typeof id!=="string"||!id||id.length>96)return denied;
 const {prisma}=await import("@/lib/db");
 const runs=await prisma.agentExecution.findMany({where:{agentId:id,agent:{is:{workspaceId,userId}}},
    select:{id:true,createdAt:true,state:true,failure:true,threadId:true,finishedAt:true,event:true,
      thread:{select:{title:true}}},
    orderBy:[{createdAt:"desc"},{id:"desc"}],take:60});
 const chats=await prisma.chatThread.findMany({where:{workspaceId,createdById:userId,agentId:id,
   execution:{is:null},
   agent:{is:{workspaceId,userId}}},
   orderBy:[{updatedAt:"desc"},{id:"desc"}],take:100,
   select:{title:true,id:true,updatedAt:true}});
 return {chats,runs:runs.map(({event,thread,...row})=>{
    const kind=(event as {kind?:unknown})?.kind;
    return {...row,title:thread?.title??"",kind:typeof kind==="string"?kind:""};
 })};
}

export async function agentPropertiesAction(workspaceId:string,pageId:string){
 const userId=await codexOwner(workspaceId);
 if(!userId||typeof pageId!=="string"||!pageId||pageId.length>96)return denied;
 const {prisma}=await import("@/lib/db");
 const rows=await prisma.property.findMany({where:{databasePageId:pageId,
   databasePage:{workspaceId,deletedAt:null,isArchived:false,type:"DATABASE"}},
   select:{id:true,name:true},orderBy:{position:"asc"}});
 return {rows};
}

export async function agentMeetingFinishedAction(workspaceId:string,pageId:string,blockId:string){
 const userId=await codexOwner(workspaceId);
 if(!userId||typeof pageId!=="string"||!pageId||pageId.length>96||
   typeof blockId!=="string"||!blockId||blockId.length>512)return denied;
 const {recordLocalEvent}=await import("../agent/trigger-events");
 return {queued:await recordLocalEvent({userId,workspaceId},{kind:"meeting",pageId,blockId})};
}

export async function setRoutineEnabledAction(workspaceId:string,agentId:string,id:string,version:string,enabled:boolean){
 const userId=await codexOwner(workspaceId);
 if(!userId||![agentId,id,version].every(v=>typeof v==="string"&&v.length&&v.length<=96))return denied;
 try{
   const {setRoutineEnabled}=await import("../agent/routines");
   await setRoutineEnabled({workspaceId,userId},agentId,id,version,enabled);
   revalidatePath("/w","layout");
   return {ok:true};
 }catch(e){return failure(e)}
}
