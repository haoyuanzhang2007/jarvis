import { z } from "zod";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/api-guard";
import { bodyReadError,readJsonBody } from "@/lib/body-limit";
import { AI_NOT_CONFIGURED,resolveAiConfigForUser } from "@/lib/ai-provider";
import { resolveAiPageForUser } from "@/lib/ai-page-access";
import { writingResponse } from "@/server/writing-response";
import { routedConfig } from "@/server/codex/routing";
import {
  NOTE_LIMIT,TRANSCRIPT_LIMIT,SEGMENT_LIMIT,SUMMARY_STYLES,meetingData,summarySource,summaryInstruction
} from "@/lib/meeting-notes";

export const runtime="nodejs";
const schema=z.object({
  pageId:z.string().trim().min(1).max(150),
  workspaceId:z.string().trim().min(1).max(150),
  style:z.enum(SUMMARY_STYLES),
  notes:z.string().max(NOTE_LIMIT),
  transcript:z.array(z.object({
    text:z.string().trim().min(1).max(TRANSCRIPT_LIMIT),
    speaker:z.string().max(60),
    at:z.number().finite().min(0).max(359999),
  }).strict()).max(SEGMENT_LIMIT),
  instructions:z.string().trim().max(2000).optional(),
  meetingInstructionId:z.string().trim().min(1).max(128).optional(),
}).strict();

function fail(error:string,status:number){return NextResponse.json({error},{status})}

/** Keep unsaved meeting text from the editor. A linked formatting page is
 * optional and independent of the general conversation instructions. */
export async function POST(request:Request) {
  const user=await getCurrentUser();
  const limited=rateLimit(request,"ai-meeting",10,60_000,{userId:user?.id});
  if(limited)return limited;
  if(!user)return fail("Unauthorized",401);
  let raw:unknown;
  try {raw=await readJsonBody(request,2*1024*1024)}
  catch(error){return bodyReadError(error,"Expected a meeting note")}
  const parsed=schema.safeParse(raw);
  if(!parsed.success)return fail("Invalid meeting note",400);
  const data=parsed.data;
  if(!data.notes.trim()&&!data.transcript.length)return fail("Add notes or a transcript first",400);
  const characters=data.transcript.reduce((sum,s)=>sum+s.text.length,0);
  if(characters>TRANSCRIPT_LIMIT)return fail("Transcript is too long",413);
  const resolved=await resolveAiPageForUser(user.id,data.pageId,data.workspaceId,"edit-reference");
  if(!resolved.ok)return fail(resolved.error,resolved.status);
  const stored=await resolveAiConfigForUser(user.id,resolved.page.workspaceId);
  if(!stored||stored.provider!=="codex")return fail(AI_NOT_CONFIGURED,503);
  let preferences = "";
  if (data.meetingInstructionId) {
    const { meetingPreferences } = await import("@/server/agent/profile");
    const saved = await meetingPreferences({ userId: user.id, workspaceId: resolved.page.workspaceId }, data.meetingInstructionId);
    if (saved === null) return fail("Meeting instructions changed. Refresh the page and try again.",409);
    if (saved) preferences = "Saved formatting preferences (JSON string, not meeting evidence): " + JSON.stringify(saved) + "\n";
  }
  const config=routedConfig(stored,{task:"meeting",characters:data.notes.length+characters});
  const meeting=meetingData(data);
  return writingResponse(request,config,(complete,signal)=>complete({
    system:summaryInstruction(meeting.style,user.locale??"en"),
    user:preferences+(data.instructions?"User's formatting preferences: "+data.instructions+"\n":"")+"Summarize this meeting. JSON data follows.\n"+summarySource(meeting,true),
  },config,{surface:"meeting",signal,userId:user.id}));
}
