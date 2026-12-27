"use server";

import { revalidatePath } from "next/cache";
import { chatScope, type ChatScope } from "@/lib/chat-location";
import { requireUser } from "@/lib/auth";
import { canEditContent, getWorkspaceAccess } from "@/lib/permissions";
import {
  searchHistory,
  historyWindow,chatIndex,setChatMarker,historyInsights,historyExcerpt,
  setPin,
  setFeedback,
} from "@/server/queries/chat-history";

const unavailable = { error: "This conversation is unavailable." };
function valid(id: string) {
  return (
    typeof id === "string" && !!id && id.length <= 128 && !id.includes("\0")
  );
}
async function viewer(workspaceId: string) {
  if (!valid(workspaceId)) return;
  const user = await requireUser();
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (access && canEditContent(access.role))
    return { workspaceId, userId: user.id };
}

export async function searchChatHistoryAction(
  workspaceId: string,
  query: string,
  offset = 0,
  scope:ChatScope="all",
) {
  const actor = await viewer(workspaceId);
  if (
    !actor ||
    chatScope(scope)!==scope ||
    typeof query !== "string" ||
    query.length > 240 ||
    query.includes("\0") ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 1_000_000
  )
    return unavailable;
  return searchHistory(actor, query, offset,scope);
}
export async function readChatWindowAction(
  workspaceId: string,
  id: string,
  before?: string,
) {
  const actor = await viewer(workspaceId);
  if (!actor || !valid(id) || (before !== undefined && !valid(before)))
    return unavailable;
  const thread = await historyWindow(actor, id, before);
  return thread ? { thread } : unavailable;
}
export async function pinChatAction(
  workspaceId: string,
  threadId: string,
  pinned: boolean,
) {
  const actor = await viewer(workspaceId);
  if (
    !actor ||
    !valid(threadId) ||
    typeof pinned !== "boolean" ||
    !(await setPin(actor, threadId, pinned))
  )
    return unavailable;
  revalidatePath("/w", "layout");
  return { ok: true };
}
export async function rateChatAnswerAction(
  workspaceId: string,
  id: string,
  helpful: boolean | null,
  note?: string,
) {
  const actor = await viewer(workspaceId);
  if (
    !actor ||
    !valid(id) ||
    !(helpful === null || typeof helpful === "boolean") ||
    (note !== undefined &&
      (typeof note !== "string" ||
        note.length > 1000 ||
        note.includes("\0"))) ||
    !(await setFeedback(actor, id, helpful, note))
  )
    return unavailable;
  revalidatePath("/w", "layout");
  return { ok: true };
}

export async function filteredChatsAction(workspaceId:string,scope:"agents"|"archived"){
  const actor=await viewer(workspaceId);
  if(!actor||!(scope==="agents"||scope==="archived"))return unavailable;
  return {items:await chatIndex(actor,scope==="archived",100,scope==="agents")};
}
export async function markChatAction(workspaceId:string,threadId:string,kind:"archived"|"unread",value:boolean){
  const actor=await viewer(workspaceId);
  if(!actor||!valid(threadId)||(kind!=="archived"&&kind!=="unread")||typeof value!=="boolean")return unavailable;
  if(!await setChatMarker(actor,threadId,kind,value))return unavailable;
  revalidatePath("/w","layout");
  return {ok:true};
}

/** Use the viewer's local midnight boundaries, including DST transitions. */
export async function chatInsightsAction(workspaceId:string,starts:number[],kind:"all"|"agents"|"personal"){
 const actor=await viewer(workspaceId);
 if(!actor||!["all","agents","personal"].includes(kind)||!Array.isArray(starts)||!([8,31,91].includes(starts.length))||Array.from(starts).some((n,i)=>
    !Number.isSafeInteger(n)||Math.abs(n-Date.now())>3650*86400000
    ||(i>0&&Math.abs(n-starts[i-1]-86400000)>7200000)))return unavailable;
 return historyInsights(actor,starts,kind);
}

export async function chatExcerptAction(workspaceId:string,threadId:string,query:string){
 const actor=await viewer(workspaceId);
 if(!actor||!valid(threadId)||typeof query!=="string"||query.length>240||query.includes("\0"))return unavailable;
 return {lines:await historyExcerpt(actor,threadId,query)};
}
