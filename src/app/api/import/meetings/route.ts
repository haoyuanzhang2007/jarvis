import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { localMode,localRequest } from "@/lib/local-mode";
import { getWorkspaceAccess,canEditContent } from "@/lib/permissions";
import { bodyReadError,readJsonBody } from "@/lib/body-limit";
import { rateLimit } from "@/lib/api-guard";
import { meetingImportSchema } from "@/lib/meeting-import";
import { meetingPageContent } from "@/lib/templates";
import { fileMeeting } from "@/server/file-meeting";
import { recordImport } from "@/server/import-history";

export const runtime="nodejs";
const send=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{"cache-control":"private, no-store"}});
const denied=()=>send({error:"You do not have permission to import here."},403);

export async function POST(request:Request){
  const headers=request.headers;
  if(!localMode()||!localRequest(headers)||headers.get("x-latent-import")!=="meeting"||
    headers.get("content-type")?.split(";")[0]!=="application/json")return denied();
  const user=await getCurrentUser();
  if(!user)return denied();
  const limited=rateLimit(request,"import-meetings",24,60_000,{userId:user.id});
  if(limited)return limited;
  let raw:unknown;
  try{
    raw=await readJsonBody(request,2*1024*1024);
  }catch(error){return bodyReadError(error)}
  const input=meetingImportSchema.safeParse(raw);
  if(!input.success)return send({error:"Review the meeting title and transcript."},400);
  const {workspaceId,title,options,transcript,duration}=input.data;
  const access=await getWorkspaceAccess(user.id,workspaceId);
  if(!access||!canEditContent(access.role))return denied();
  const content=meetingPageContent(options);
  const blockId=randomUUID();
  content[0].attrs={
    ...content[0].attrs,id:blockId,transcript,
    duration:transcript.reduce((end,line)=>Math.max(end,line.at),duration)
  };
  const note=await fileMeeting({workspaceId,userId:user.id,role:access.role},{
    title,content,source:"import",icon:"📄",filing:options.filing
  });
  if("error" in note)return send(note,400);
  await recordImport(workspaceId,user.id,note.id,"audio");
  revalidatePath("/w","layout");
  return send({id:note.id,blockId});
}
