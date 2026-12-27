"use server";

import type { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { searchScopeFor } from "@/lib/guest-access";
import { getWorkspaceAccess } from "@/lib/permissions";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import { buildInbox } from "@/lib/notification-inbox";
import { parseCommentBody, toPlainText } from "@/lib/comment-body";
import { splitCommentFiles } from "@/lib/comment-files";
import { markdownToText } from "@/lib/markdown";
import { inboxStates, type InboxBatch, type InboxOperation, type InboxRow, type InboxState } from "@/lib/inbox-panel";
import { getUnreadNotificationCount } from "@/server/queries/notifications";

const pageSize=50;
function string(value:unknown) { return typeof value==="string" && value.length<=256 ? value:undefined; }
function record(value:unknown):Record<string,unknown> {
  return value!==null && typeof value==="object" && !Array.isArray(value) ? value as Record<string,unknown>:{};
}
async function identity(workspaceId:string) {
  if(!string(workspaceId))return null;
  const user=await requireUser();
  const access=await getWorkspaceAccess(user.id,workspaceId);
  if(!access)return null;
  const scope={
    userId:user.id,payload:{path:["workspaceId"],equals:workspaceId},
  } satisfies Prisma.NotificationWhereInput;
  return {userId:user.id,access,scope};
}

/** The sidebar can stay open as the document changes. Resolve destinations
 * afresh, so stale notifications cannot reveal a now-inaccessible page. */
export async function loadInboxAction(workspaceId:string,state:InboxState,cursor?:string):Promise<InboxBatch|null>{
  if(!inboxStates.includes(state)||(cursor!==undefined&&!string(cursor)))return null;
  const owner=await identity(workspaceId);
  if(!owner)return null;
  const {userId,access,scope}=owner;
  const activity=state==="activity";
  const order={orderBy:[{createdAt:"desc" as const},{id:"desc" as const}],take:pageSize+1,
    ...(cursor?{cursor:{id:cursor},skip:1}:{})};
  const [allowed,count,prefs,source]=await Promise.all([
    searchScopeFor(userId,workspaceId,access.role),
    getUnreadNotificationCount(userId,workspaceId),
    prisma.user.findUnique({where:{id:userId},select:{notificationPrefs:true}}),
    activity ? prisma.activity.findMany({
      ...order,where:{workspaceId,targetType:{in:["page","comment"]}},
      select:{id:true,action:true,targetId:true,targetType:true,meta:true,createdAt:true},
    }).then(rows=>rows.map(row=>({
      id:row.id,createdAt:row.createdAt,type:row.action,read:true,archivedAt:null,
      payload:{pageId:row.targetType==="page"?row.targetId:record(row.meta).pageId,
        commentId:row.targetType==="comment"?row.targetId:null},
    }))) : prisma.notification.findMany({
      ...order,
      where:{...scope,archivedAt:state==="archived"?{not:null}:null,...(state==="unread"?{read:false}:{})},
      select:{id:true,read:true,createdAt:true,archivedAt:true,type:true,payload:true},
    }),
  ]);
  const items=source.slice(0,pageSize).map(row=>({...row,data:record(row.payload)}));
  const pageIds=Array.from(new Set(items.flatMap(({data})=>{
    const id=string(data.pageId);
    return id&&(!allowed||allowed.has(id))?[id]:[];
  })));
  const pages=pageIds.length ? await prisma.page.findMany({
    where:{id:{in:pageIds},workspaceId,deletedAt:null},
    select:{id:true,title:true,permissions:{where:{userId},select:{level:true},take:1}},
  }):[];
  const titles=new Map(pages.filter(page=>pageCapabilitiesFromRelation(access.role,page.permissions).read)
    .map(page=>[page.id,page.title]));
  const comments=items.flatMap(({data})=>{
    const pageId=string(data.pageId),id=string(data.commentId);
    return pageId&&id&&titles.has(pageId)?[{id,pageId}]:[];
  });
  const excerpts=comments.length ? await prisma.comment.findMany({
    where:{OR:comments},select:{id:true,pageId:true,body:true,blockId:true},
  }):[];
  const text=new Map(excerpts.map(comment=>[comment.id,comment]));
  const rows:InboxRow[]=[];
  for(const {data,...item} of items){
    const pageId=string(data.pageId);
    if(pageId&&!titles.has(pageId))continue;
    const commentId=string(data.commentId);
    const comment=commentId?text.get(commentId):undefined;
    if(commentId&&(!comment||comment.pageId!==pageId))continue;
    if(activity&&!pageId)continue;
    if(!pageId&&access.role==="GUEST")continue;
    let detail=string(data.date);
    if(comment) {
      const {text,files}=splitCommentFiles(comment.body.slice(0,900),workspaceId);
      const plain=toPlainText(parseCommentBody(text));
      const preview=item.type==="agent.reply"?markdownToText(plain):plain;
      detail=(preview.trim()||files[0]?.name||"").slice(0,220);
    }
    rows.push({
      id:item.id,type:item.type,createdAt:item.createdAt.toISOString(),
      archived:!!item.archivedAt,read:item.read || !!item.archivedAt,pageId,commentId,ticketId:string(data.ticketId),
      blockId:comment?.blockId || string(data.blockId),
      title:pageId ? titles.get(pageId) || "" : string(data.title) || "",
      actor:string(data.agentName),
      detail,
    });
  }
  return {
    rows:activity ? rows : buildInbox(rows,prefs?.notificationPrefs).flatMap(bucket=>bucket.items),
    more:source.length>pageSize ? items[items.length-1].id:null,count,
  };
}

export async function changeInboxAction(workspaceId:string,operation:InboxOperation,id?:string){
  const owner=await identity(workspaceId);
  if(!owner || !["read","unread","archive","restore"].includes(operation)||
      (id!==undefined&&!string(id)) || (id===undefined&&operation!=="read"&&operation!=="archive"))return null;
  const where={...owner.scope,...(id?{id}:{}),
    archivedAt:operation==="restore"?{not:null}:null};
  // Retain the original read flag while archived. Undo can then restore a
  // mixed batch, including rows outside the visible page, in one operation.
  const archivedAt = operation==="archive" ? new Date() : null;
  const result=await prisma.notification.updateMany({
    where,data:operation==="restore"?{archivedAt:null,read:true}:archivedAt?{archivedAt}:{read:operation==="read"},
  });
  return {changed:result.count,count:await getUnreadNotificationCount(owner.userId,workspaceId),archivedAt:archivedAt?.getTime()};
}

export async function undoInboxArchiveAction(workspaceId:string,stamp:number,id?:string) {
  const age = Date.now() - stamp;
  if(!Number.isSafeInteger(stamp)||age<0||age>60_000||(id!==undefined&&!string(id)))return null;
  const owner=await identity(workspaceId);
  if(!owner)return null;
  // A later unarchive/re-archive changes the timestamp and wins over an old toast.
  const result=await prisma.notification.updateMany({
    where:{...owner.scope,...(id?{id}:{}),archivedAt:new Date(stamp)},
    data:{archivedAt:null},
  });
  return {changed:result.count,count:await getUnreadNotificationCount(owner.userId,workspaceId)};
}
