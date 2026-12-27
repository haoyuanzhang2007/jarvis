import {describe,expect,it,vi} from "vitest";
import type {Prisma} from "@prisma/client";
import {documentReminders,deliverReminders,reminderChanges} from "./page-reminders";
import {dateOptions} from "@/lib/inline-date";

const now=new Date("2026-09-18T07:00:00Z");
const date=dateOptions("remind me today",now,"Asia/Shanghai","en")[0];
const mention={type:"mention",attrs:{type:"date",id:date.id,dateValue:date.value,mentionKey:"blk_clock"}};
function document(...nodes:unknown[]){
  return {type:"doc",content:[{type:"tabSet",attrs:{id:"tabs-a"},content:[{type:"tabPanel",content:[
    {type:"paragraph",content:nodes},
  ]}]}]};
}
const doc=document(mention);
const owner={workspaceId:"demo",userId:"lin",locale:"en"};

describe("local page alarms",()=>{
  it("schedules only stable keyed date nodes and maintains unchanged tokens around edits",()=>{
    expect(documentReminders(document({type:"text",text:JSON.stringify(mention)},{type:"html",attrs:{code:mention}}, {type:"mention",attrs:{...mention.attrs,id:"2026-03-30"}})).size).toBe(0);
    const alarms=documentReminders(document(mention,mention));
    expect(alarms.size).toBe(1);
    const [alarm]=alarms.values();
    expect(alarm.dueAt.toISOString()).toBe("2026-09-18T01:00:00.000Z");
    expect(alarm.blockId).toBe("tabs-a");
    expect(reminderChanges(null,doc,"lin")).toMatchObject({
      reminders:{createMany:{data:[{token:alarm.token,userId:"lin",dueAt:alarm.dueAt}],skipDuplicates:true}},
    });
    expect(reminderChanges(doc,document(mention,{type:"text",text:"changed"}),"lin")).toEqual({});
    expect(reminderChanges(doc,null,"lin")).toEqual({reminders:{deleteMany:{userId:"lin",deliveredAt:null,token:{in:[alarm.token]}}}});
  });
  function db(content:unknown=doc){
    const [due]=documentReminders(doc).values();
    const tx={
      pageReminder:{
        findFirst:vi.fn().mockResolvedValueOnce(due).mockResolvedValue(null),
        findMany:vi.fn().mockResolvedValue([{pageId:"course",token:due.token,dueAt:due.dueAt}]),
        deleteMany:vi.fn(),updateMany:vi.fn().mockResolvedValue({count:1}),
      },
      page:{findMany:vi.fn().mockResolvedValue([{id:"course",title:"Summary",permissions:[],content}])},
      notification:{create:vi.fn()},
    };
    return {...tx,run:()=>deliverReminders(tx as unknown as Prisma.TransactionClient,owner,now)};
  }
  it("claims in the same transaction as the linked notification and skips the losing window",async()=>{
    const tx=db();
    expect(await tx.run()).toEqual({changed:true,next:null});
    expect(tx.pageReminder.updateMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({
      deliveredAt:null,userId:"lin",pageId:"course",page:{workspaceId:"demo",deletedAt:null,isArchived:false},
    })}));
    expect(tx.notification.create).toHaveBeenCalledWith({data:{userId:"lin",type:"page.reminder",payload:expect.objectContaining({
      pageId:"course",blockId:"tabs-a",workspaceId:"demo",date:"2026/09/18",
    })}});
    const lost=db();
    lost.pageReminder.updateMany.mockResolvedValue({count:0});
    expect((await lost.run()).changed).toBe(false);
    expect(lost.notification.create).not.toHaveBeenCalled();
  });
  it("discards an alarm removed in another client without sending a stale notification",async()=>{
    const tx=db(document());
    expect((await tx.run()).changed).toBe(false);
    expect(tx.notification.create).not.toHaveBeenCalled();
    expect(tx.pageReminder.deleteMany).toHaveBeenCalledOnce();
  });
  it("arms one timer rather than loading pages when all due dates are in the future",async()=>{
    const tx=db();
    const dueAt=new Date(now.getTime()+80_000);
    tx.pageReminder.findFirst.mockReset().mockResolvedValue({dueAt});
    expect(await tx.run()).toEqual({changed:false,next:dueAt.getTime()});
    expect(tx.page.findMany).not.toHaveBeenCalled();
  });
});
