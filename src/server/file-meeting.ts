import type { Prisma } from "@prisma/client";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import { canEditContent } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import type { RichNode } from "@/lib/blocks";
import { pageSearchText } from "@/lib/search";
import { meetingFilingSchema,resolveMeetingDatabase, type MeetingSource } from "@/lib/meeting-filing";
import { canFileIn, type DestinationActor } from "./page-destination";
import { createRowCellsInTransaction } from "./row-cells";

export type NewNote={
  title:string;icon:string;content:RichNode[];
  source:MeetingSource;filing?:unknown;eventId?:string;
};
const denied = {error:"Choose an editable meetings database in this workspace."};

/** A rule names a database, not an authorization grant. Recheck every
 * destination at creation, including primary cells, defaults and unique IDs.
 * Opening a previously linked calendar note never files a second copy. */
export async function fileMeeting(actor:DestinationActor,note:NewNote){
  const {workspaceId,userId}=actor;
  if(!canEditContent(actor.role))return denied;
  const validated=meetingFilingSchema.safeParse(note.filing??{workspace:null,personal:null,rules:[]});
  if(!validated.success)return {error:"Review your meeting filing rules."};
  const parentId=resolveMeetingDatabase(validated.data,note.source,note.title);
  const doc={type:"doc",content:note.content};
  return prisma.$transaction(async tx=>{
    if(note.eventId){
      // Serialize two windows opening notes for the same calendar entry.
      const [event]=await tx.$queryRaw<{notesPageId:string|null}[]>`
        SELECT "notesPageId" FROM "CalendarEvent"
        WHERE "workspaceId"=${workspaceId} AND "id"=${note.eventId} FOR UPDATE`;
      if(!event)return {error:"Event not found."};
      if(event.notesPageId){
        const linked=await tx.page.findFirst({where:{id:event.notesPageId,workspaceId,deletedAt:null},select:{id:true,permissions:{where:{userId},select:{level:true},take:1}}});
        if(linked){
          if(!pageCapabilitiesFromRelation(actor.role,linked.permissions).read)return {error:"Event notes are unavailable."};
          return {id:linked.id,existing:true};
        }
      }
    }
    if(parentId&&!await canFileIn(actor,parentId,"DATABASE",tx))return denied;
    const last=await tx.page.findFirst({
      where:{workspaceId,parentId},orderBy:{position:"desc"},select:{position:true}
    });
    const page=await tx.page.create({
      data:{
        workspaceId,parentId,createdById:userId,position:(last?.position??0)+1000,
        title:note.title,icon:note.icon,content:doc as Prisma.InputJsonValue,
        searchText:pageSearchText(note.title,doc),
      },
      select:{id:true},
    });
    if(parentId)await createRowCellsInTransaction(tx,parentId,page.id,note.title);
    if(note.eventId)await tx.calendarEvent.update({
      where:{id:note.eventId},data:{notesPageId:page.id}
    });
    return {id:page.id,existing:false};
  });
}
