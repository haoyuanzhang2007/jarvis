"use server";

import { revalidatePath } from "next/cache";
import { saveProfile } from "@/server/agent/profile";
import { codexOwner } from "@/server/codex/access";
import { undoChanges } from "@/server/agent/journal";
import { ToolError } from "@/server/agent/common";
import { saveAnswerTable } from "@/server/agent/tables";

export async function undoAgentChangesAction(workspaceId: string, threadId: string, messageId: string, onlyId?: string) {
  const userId = await codexOwner(workspaceId);
  if (!userId) return { error: "Only this workspace's local owner can undo this change." };
  if (!threadId || !messageId || [threadId, messageId, onlyId ?? ""].some(id => typeof id !== "string" || id.length > 128)) {
    return { error: "Choose a saved change." };
  }
  try {
    const result = await undoChanges({ userId, workspaceId }, threadId, messageId, onlyId);
    revalidatePath("/w", "layout");
    return result;
  } catch (error) {
    return { error: error instanceof ToolError ? error.message : "Could not safely undo these changes. No newer edits were overwritten." };
  }
}

export async function saveAnswerTableAction(workspaceId: string, threadId: string, messageId: string, index: number, version: string) {
  if (!Number.isSafeInteger(index) || index < 0 ||
      [workspaceId, threadId, messageId, version].some(id => typeof id !== "string" || !id || id.length > 128)) {
    return { error: "Choose a table from a saved answer." };
  }
  const userId = await codexOwner(workspaceId);
  if (!userId) return { error: "Only this workspace's local owner can create this database." };
  try {
    const result = await saveAnswerTable({ userId, workspaceId }, threadId, messageId, index, version);
    revalidatePath("/w", "layout");
    return result;
  } catch (error) {
    return { error: error instanceof ToolError ? error.message : "Could not create the database. Please try again." };
  }
}

export async function downloadAgentFileAction(workspaceId: string, request: unknown, native: boolean) {
  const { deliverDownload, requestSchema, savedDownload } = await import("@/server/agent/downloads");
  const input = requestSchema.safeParse(request);
  if (typeof workspaceId !== "string" || !workspaceId || workspaceId.length > 128 ||
      typeof native !== "boolean" || !input.success) return { error: "Choose a saved file." };
  const userId = await codexOwner(workspaceId);
  if (!userId) return { error: "Only this workspace's local owner can download this file." };
  try {
    const saved = await savedDownload({ workspaceId, userId }, input.data);
    return await deliverDownload(saved, native);
  } catch (error) {
    return { error: error instanceof ToolError ? error.message : "Could not prepare this file for download." };
  }
}

export async function saveAgentProfileAction(workspaceId:string, input:unknown) {
  if(typeof workspaceId!=="string" || !workspaceId || workspaceId.length>128)return {error:"Choose a workspace."};
  const userId=await codexOwner(workspaceId);
  if(!userId)return {error:"Only the local owner may change agent settings."};
  try{
    const profile=await saveProfile({workspaceId,userId},input);
    revalidatePath("/w","layout");
    return {profile};
  }catch(error){
    return {error:error instanceof ToolError?error.message:"Could not save agent settings. Reopen and try again."};
  }
}


export async function listRecoveryCopiesAction(workspaceId:string){
  if(typeof workspaceId!=="string"||!workspaceId||workspaceId.length>128)return [];
  const userId=await codexOwner(workspaceId);
  if(!userId)return [];
  const {recoveryList}=await import("@/server/agent/file-recovery");
  return recoveryList({userId,workspaceId});
}
export async function removeRecoveryCopyAction(workspaceId:string,id:string){
  if(typeof workspaceId!=="string"||!workspaceId||workspaceId.length>128||
    typeof id!=="string"||!/^[0-9a-f]{64}$/.test(id))return false;
  const userId=await codexOwner(workspaceId);
  if(!userId)return false;
  const {discardRecovery}=await import("@/server/agent/file-recovery");
  try{await discardRecovery({userId,workspaceId},id);return true}
  catch{return false}
}


/** The client selects saved IDs only. The reviewed text is always read from
 * the owner’s answer, never from the request. The UI refreshes the affected
 * document and answer after this action has committed. */
export async function reviewAgentSuggestionsAction(workspaceId: string, input: unknown) {
  if(typeof workspaceId!=="string" || !workspaceId || workspaceId.length>128)return {error:"Invalid workspace."};
  const userId=await codexOwner(workspaceId);
  if(!userId)return {error:"Only the workspace owner can review these suggestions."};
  try {
    const {reviewSuggestions}=await import("@/server/agent/suggestions");
    return await reviewSuggestions({workspaceId,userId},input);
  } catch(error){
    return {error:error instanceof ToolError?error.message:"Could not apply these suggestions. Reopen the answer and try again."};
  }
}
