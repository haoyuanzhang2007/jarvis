import type { Prisma } from "@prisma/client";
import { readInlineDate, reminderInstant, inlineDateLabel, type InlineDateValue } from "@/lib/inline-date";
import { pendingReminders, nextReminderAt } from "./local-schedule";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";

type Reminder = {
  token: string;
  dueAt: Date;
  blockId?: string;
  date: InlineDateValue;
};

type Node = { type?: string; attrs?: Record<string, unknown>; content?: Node[] };

/** Walk document nodes only. A pasted HTML string, code example or a comment
 * mentioning "remind me" cannot create a scheduled job. */
export function documentReminders(content: unknown) {
  const reminders = new Map<string, Reminder>();
  const doc = content as Node | null;
  if (doc?.type !== "doc" || !Array.isArray(doc.content)) return reminders;
  const visit = (node: Node, blockId: string | undefined, depth: number) => {
    if (!node || depth > 64 || reminders.size >= 512) return;
    const attrs = node.attrs;
    if (node.type === "mention") {
      if (attrs?.type !== "date" || typeof attrs.mentionKey !== "string" ||
          !/^[\w-]{1,120}$/.test(attrs.mentionKey) || !attrs.dateValue) return;
      const date = readInlineDate(attrs.dateValue);
      if (!date || date.start.slice(0,10) !== attrs.id) return;
      const instant = reminderInstant(date);
      if (instant === null || !Number.isFinite(instant)) return;
      const token = attrs.mentionKey+"@"+instant;
      if(!reminders.has(token)) reminders.set(token,{token,dueAt:new Date(instant),date,blockId});
      return;
    }
    if (!Array.isArray(node.content)) return;
    const parent=blockId ?? (typeof attrs?.id === "string" && /^[\w-]{1,160}$/.test(attrs.id) ? attrs.id : undefined);
    for (const child of node.content) visit(child,parent,depth+1);
  };
  for (const node of doc.content) visit(node,undefined,0);
  return reminders;
}

/** Use a nested write so no timer can observe half a page edit. In the common
 * case of typing around an unchanged alarm there are no additional SQL writes. */
export function reminderChanges(before: unknown, after: unknown, userId:string) {
  const previous=documentReminders(before);
  const next=documentReminders(after);
  const remove=[...previous.keys()].filter(token=>!next.has(token));
  const add=[...next.values()].filter(item=>!previous.has(item.token))
    .map(({token,dueAt})=>({userId,token,dueAt}));
  if (add.length===0 && remove.length===0) return {};
  return {
    reminders:{
      ...(remove.length ? {deleteMany:{userId,deliveredAt:null,token:{in:remove}}} : {}),
      ...(add.length ? {createMany:{data:add,skipDuplicates:true}} : {}),
    },
  } satisfies Prisma.PageUncheckedUpdateInput;
}

type Owner = {userId:string;workspaceId:string;locale:string};
export async function deliverReminders(tx:Prisma.TransactionClient, owner:Owner, now:Date) {
  const {userId,workspaceId,locale}=owner;
  const scope = pendingReminders(owner);
  const findNext = () => nextReminderAt(tx, owner);
  const first=await findNext();
  if(first===null || first>now.getTime())return {changed:false,next:first};
  const due=await tx.pageReminder.findMany({
    where:{...scope,dueAt:{lte:now}},orderBy:[{dueAt:"asc"},{token:"asc"}],take:32,
    select:{pageId:true,token:true,dueAt:true},
  });
  const pages=await tx.page.findMany({
    where:{id:{in:[...new Set(due.map(row=>row.pageId))]},workspaceId,deletedAt:null,isArchived:false},
    select:{id:true,title:true,content:true,permissions:{where:{userId},select:{level:true},take:1}},
  });
  const current=new Map(pages.filter(page=>pageCapabilitiesFromRelation("OWNER",page.permissions).read)
    .map(page=>[page.id,{title:page.title,items:documentReminders(page.content)}]));
  let changed=false;
  for(const {pageId,token,dueAt} of due){
    const page=current.get(pageId);
    const alarm=page?.items.get(token);
    const where={...scope,pageId,token,dueAt};
    // Undo, an import or an old editor can change a page while the window is
    // asleep. Only deliver a still-present alarm, exactly once across windows.
    if(!page || !alarm || alarm.dueAt.getTime()!==dueAt.getTime()){
      await tx.pageReminder.deleteMany({where});
      continue;
    }
    const claim=await tx.pageReminder.updateMany({where,data:{deliveredAt:now}});
    if(!claim.count)continue;
    await tx.notification.create({data:{userId,type:"page.reminder",payload:{
      pageId,workspaceId,pageTitle:page.title,blockId:alarm.blockId ?? null,
      date:inlineDateLabel(alarm.date,locale),dueAt:dueAt.toISOString(),
    }}});
    changed=true;
  }
  return {changed,next:await findNext()};
}
