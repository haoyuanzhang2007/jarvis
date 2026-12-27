import {z} from "zod";
import {getCurrentUser} from "@/lib/auth";
import {rateLimit} from "@/lib/api-guard";
import {bodyReadError,readJsonBody} from "@/lib/body-limit";
import {codexOwner} from "@/server/codex/access";
import {cancelExecution,claimExecution,readyForWork} from "@/server/agent/execution-queue";
import {performExecution} from "@/server/agent/trigger-runner";

export const runtime="nodejs";
const id=z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/);
const input=z.discriminatedUnion("action",[
 z.object({workspaceId:id,action:z.literal("check")}).strict(),
 z.object({workspaceId:id,action:z.literal("run")}).strict(),
 z.object({workspaceId:id,action:z.literal("stop"),id}).strict()
]);
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{"cache-control":"no-store"}});
const denied=()=>reply({error:"Local owner only."},403);

/** No prompt, arbitrary target, model or 'run this agent' input. A run always
 * starts with a due, saved and enabled trigger in the owner's local workspace. */
export async function POST(request:Request){
 const site=request.headers.get("sec-fetch-site");
 if((site&&site!=="same-origin")||request.headers.get("x-latent-agent-task")!=="1"||
    request.headers.get("content-type")?.split(";")[0]!=="application/json")return denied();
 const user=await getCurrentUser();
 if(!user)return denied();
 const limited=rateLimit(request,"agent-tasks",60,60_000,{userId:user.id});
 if(limited)return limited;
 let payload;
 try{payload=input.safeParse(await readJsonBody(request,1024))}catch(e){return bodyReadError(e)}
 if(!payload.success)return reply({error:"Invalid task."},400);
 const {workspaceId,action}=payload.data;
 if(!await codexOwner(workspaceId,user.id))return denied();
 const actor={workspaceId,userId:user.id};
 if(action==="stop")return reply({ok:await cancelExecution(actor,payload.data.id)});
 if(action==="check")return reply({ready:await readyForWork(actor)});
 const job=await claimExecution(actor);
 if(!job)return new Response(null,{status:204});
 const encoder=new TextEncoder();
 let detached=false;
 const stream=new ReadableStream<Uint8Array>({
  async start(controller){
   try{
     await performExecution(actor,job,update=>{
       if(detached)return;
       try{controller.enqueue(encoder.encode(JSON.stringify(update)+"\n"))}catch{detached=true}
     });
   }finally{if(!detached)controller.close()}
  },
  cancel(){detached=true}
 });
 return new Response(stream,{headers:{"content-type":"application/x-ndjson; charset=utf-8","cache-control":"no-store","X-Accel-Buffering":"no"}});
}
