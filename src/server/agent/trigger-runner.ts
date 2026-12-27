import {resolveAiConfig} from "@/lib/ai-provider";
import {conversationSessionId} from "@/lib/ai-session";
import {choiceName} from "@/lib/codex-routing";
import type {TriggerUpdate} from "@/lib/agent-trigger";
import {chatHint,routedConfig} from "../codex/routing";
import {getCustomAgent} from "./custom";
import {finishExecution,isExecutionLive,RUN_LIMIT,type ClaimedExecution} from "./execution-queue";
import {runTriggeredTurn} from "./response";
import type {Actor} from "./common";

/** Uses a server-owned abort signal. Navigation cannot cancel a committed
 * instruction. A stop, permission change, or stale settings can cancel it. */
export async function performExecution(actor:Actor,job:ClaimedExecution,publish:(update:TriggerUpdate)=>void){
 const stop=new AbortController();
 const signal=AbortSignal.any([stop.signal,AbortSignal.timeout(RUN_LIMIT)]);
 const changed=new Set<string>();
 let state:"failed"|"completed"|"cancelled"="failed";
 let failure="unavailable";
 let checking=false;
 const inspect=async()=>{
   if(checking||signal.aborted)return;
   checking=true;
   try{
     if(!await isExecutionLive(actor,job))stop.abort();
   }catch{stop.abort()}
   finally{checking=false}
 };
 const timer=setInterval(()=>void inspect(),2000);
 const {threadId,agentId,event}=job;
 try{
   const [assigned,config]=await Promise.all([
     getCustomAgent(actor,agentId,threadId),resolveAiConfig(actor.workspaceId)
   ]);
   if(!assigned||config?.provider!=="codex"||assigned.version!==job.version||!await isExecutionLive(actor,job)){
     state="cancelled";
     return;
   }
   publish({type:"started",id:job.id,threadId,agentId});
   const question=job.instruction;
   const meetingBlockId=event.kind==="meeting"?event.blockId:undefined;
   const sourcePageIds=event.pageId?[event.pageId]:[];
   const routed=routedConfig({...config,sessionId:conversationSessionId(threadId)},
    chatHint({question,meetingBlockId,sourcePageIds}),assigned.model);
   failure="interrupted";
   const ok=await runTriggeredTurn({
     ...actor,assigned,execution:job,question,threadId,meetingBlockId,history:0,
     activePageId:event.pageId,pageId:event.pageId,sourcePageIds,
     sources:{workspace:true,followPage:true,files:false},model:routed.model,config:routed,
   },signal,frame=>{
     if(frame.type==="model")publish({type:"model",label:choiceName(frame.decision)});
     if(frame.type==="change"){
       if(frame.change.pageId)changed.add(frame.change.pageId);
       if(frame.change.source?.id)changed.add(frame.change.source.id);
     }
   });
   if(!signal.aborted&&ok)state="completed";
 }catch{
   // Preserve a bounded user-facing status only. Partial writes and Undo
   // are recorded in the normal conversation, even on provider failure.
 }finally{
   clearInterval(timer);
   if(stop.signal.aborted)state="cancelled";
   else if(signal.aborted){state="failed";failure="timeout"}
   await finishExecution(actor,job,state,state==="failed"?failure:undefined);
   publish({type:"finished",state,threadId,agentId,pages:[...changed]});
 }
}
