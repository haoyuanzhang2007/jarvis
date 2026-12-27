import { notificationHref, type InboxNotification } from "./notification-inbox";

export const inboxCategories=["discussion","mention","task","update"] as const;
export type InboxCategory=typeof inboxCategories[number];
export const inboxStates=["all","unread","archived","activity"] as const;
export type InboxState=typeof inboxStates[number];
export function inboxState(value:unknown):InboxState {
  return inboxStates.find(state => state===value) ?? "all";
}
export type InboxOperation="read"|"unread"|"archive"|"restore";
export type InboxRow = InboxNotification & {
  archived:boolean;
  title:string;
  detail?:string;
  actor?:string;
  count?:number;
  ticketId?:string;
};
export type InboxBatch = {rows:InboxRow[];more:string|null;count:number};
export function inboxCategory(type:string):InboxCategory {
  if(type==="agent.reply"||type==="page.reminder"||type==="template.run")return "task";
  if(type==="page.mention")return "mention";
  if(type.startsWith("comment."))return "discussion";
  return "update";
}
export function inboxLabel(item:InboxRow,zh:boolean){
  const who=item.actor || (zh?"AI 助手":"Your agent");
  const page=item.title || (zh?"无标题":"Untitled");
  switch(item.type) {
    case "page.reminder":return (zh?"提醒 · ":"Reminder · ")+page;
    case "agent.reply":return zh?who+" 在「"+page+"」中回复了你":who+" replied in "+page;
    case "page.review":return zh?"请复核「"+page+"」":"Review "+page;
    case "page.mention":return zh?"有人在「"+page+"」中提及了你":"You were mentioned in "+page;
    case "page.shared":return zh?"与你分享了「"+page+"」":page+" was shared with you";
    case "row.edited":return zh?"修改了「"+page+"」"+(item.count?"（"+item.count+" 次）":""):"Edited "+page+(item.count?" ("+item.count+" changes)":"");
    case "comment.edited":return zh?"修改了「"+page+"」中的评论":"Edited a comment in "+page;
    case "comment.resolved":return zh?"解决了「"+page+"」中的讨论":"Resolved a discussion in "+page;
    case "page.updated":return zh?"「"+page+"」已更新":page+" was updated";
    case "ticket.assigned":return zh?"分配给你的任务 · "+page:"Assigned to you · "+page;
    case "comment.reply":return zh?"「"+page+"」有新回复":"New reply in "+page;
    case "comment.created":return zh?"「"+page+"」有新评论":"New comment in "+page;
    case "page.created":return zh?"创建了「"+page+"」":"Created "+page;
    case "page.restored":return zh?"恢复了「"+page+"」":"Restored "+page;
    case "page.imported":return zh?"导入了「"+page+"」":"Imported "+page;
    case "page.unshared":return zh?"取消了「"+page+"」的分享":"Stopped sharing "+page;
    case "page.archived":return zh?"将「"+page+"」移到了回收站":"Moved "+page+" to Trash";
    case "page.moved":return zh?"移动了「"+page+"」":"Moved "+page;
    default:return page;
  }
}

export function inboxTarget(slug:string,row:InboxRow){return notificationHref(row,slug);}

export function inboxDay(iso:string,now:Date) {
  const date=new Date(iso);
  const key=(d:Date)=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate());
  const days=(key(now)-key(date))/86_400_000;
  return days<=0?"today":days===1?"yesterday":days<7?"week":"older";
}

export function inboxAfter(row:InboxRow,operation:InboxOperation):InboxRow {
  if (operation==="archive")return {...row,read:true,archived:true};
  if (operation==="restore")return {...row,archived:false};
  return {...row,read:operation==="read",archived:false};
}

/** A single edit gesture can produce several cell-write activity records.
 * Group consecutive changes only. Replies and reminders remain addressable. */
export function groupRelatedChanges(rows:InboxRow[]) {
  const result:InboxRow[]=[];
  for(const row of rows){
    const last=result.at(-1);
    if(last && row.type==="row.edited" && last.type===row.type && row.pageId && last.pageId===row.pageId
      && Math.abs(Date.parse(last.createdAt)-Date.parse(row.createdAt))<5*60_000) {
      result[result.length-1]={...last,count:(last.count??1)+1};
    } else result.push(row);
  }
  return result;
}
