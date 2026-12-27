"use server";
import {prosemirrorToText} from "@/lib/blocks";
import {requireUser} from "@/lib/auth";
import {prisma} from "@/lib/db";
import {getWorkspaceAccess,canEditContent} from "@/lib/permissions";
import {pageScopeFor,searchScopeFor} from "@/lib/guest-access";
import {getTrash} from "@/server/queries/workspaces";

export async function trashIndexAction(workspaceId:string){
 const {id}=await requireUser();
 if(typeof workspaceId!=="string"||!workspaceId||workspaceId.length>128)return null;
 const access=await getWorkspaceAccess(id,workspaceId);
 if(!access)return null;
 const pages=await getTrash(workspaceId,await pageScopeFor(id,workspaceId,access.role));
 return {editable:canEditContent(access.role),
   pages:pages.map(page=>({...page,deletedAt:page.deletedAt!.getTime()}))};
}

/** The navigation tree may contain ancestors the reader cannot open. The
 * title list is never authority to fetch their content. */
export async function trashExcerptAction(workspaceId:string,pageId:string){
 const {id}=await requireUser();
 if(![workspaceId,pageId].every(s=>typeof s==="string"&&s.length&&s.length<=128))return null;
 const access=await getWorkspaceAccess(id,workspaceId);
 if(!access)return null;
 const scope=await searchScopeFor(id,workspaceId,access.role);
 if(scope&&!scope.has(pageId))return null;
 const page=await prisma.page.findFirst({where:{id:pageId,workspaceId,deletedAt:{not:null}},select:{content:true}});
 if(!page)return null;
 const text=prosemirrorToText(page.content);
 return {text:text.slice(0,4000),truncated:text.length>4000};
}
