"use server";

import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canEditContent, getWorkspaceAccess } from "@/lib/permissions";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import { pageSearchText } from "@/lib/search";
import { sourceTableAt, tableSource } from "@/lib/table-source";

/** Read the source inside the workspace, then commit the database, view,
 * properties, row pages and values atomically. No caller-provided row data. */
export async function createTableSourceAction(workspaceId:string,pageId:string,path:number[],revision:string){
  const user=await requireUser();
  const zh=user.locale?.startsWith("zh")??false;
  const denied={error:zh?"无权在此页面创建数据库。":"You cannot create a database on this page."};
  if(!workspaceId||!pageId||typeof workspaceId!=="string"||typeof pageId!=="string")return denied;
  const access=await getWorkspaceAccess(user.id,workspaceId);
  if(!access||!canEditContent(access.role))return denied;
  const result=await prisma.$transaction(async tx=>{
    const parent=await tx.page.findUnique({
      where:{id:pageId,workspaceId,deletedAt:null,locked:false},
      select:{content:true,teamspaceId:true,permissions:{where:{userId:user.id},take:1,select:{level:true}}},
    });
    if(!parent||!pageCapabilitiesFromRelation(access.role,parent.permissions).edit)return denied;
    const original=sourceTableAt(parent.content,path);
    const source=original&&tableSource(original,zh);
    if(!source||source.revision!==revision)return {error:zh?"表格已更改，请保存后重试。":"The table changed. Save and try again."};
    const {names,rows}=source;
    const tail=await tx.page.findFirst({where:{workspaceId,parentId:pageId},orderBy:{position:"desc"},select:{position:true}});
    const owner={workspaceId,createdById:user.id,teamspaceId:parent.teamspaceId};
    const page=await tx.page.create({
      data:{...owner,parentId:pageId,title:zh?"新建数据库":"New database",type:"DATABASE",position:(tail?.position??0)+1000},
      select:{id:true,title:true},
    });
    const columns=await tx.property.createManyAndReturn({
      data:names.map((name,i)=>({
        databasePageId:page.id,name,type:"TEXT" as const,position:(i+1)*1000,
        config:(i===0?{primary:true}:{}) as Prisma.InputJsonValue,
      })),
      select:{id:true,position:true},
    });
    columns.sort((a,b)=>a.position-b.position);
    await tx.databaseView.create({data:{
      databasePageId:page.id,name:zh?"表格":"Table",type:"TABLE",position:1000,
    }});
    for(let offset=0;offset<rows.length;offset+=300){
      const batch=rows.slice(offset,offset+300);
      const records=await tx.page.createManyAndReturn({
        data:batch.map(({values,content},i)=>({
          ...owner,parentId:page.id,title:values[0],position:(offset+i+1)*1000,
          searchText:pageSearchText(values[0],content),
          ...(content?{content:content as Prisma.InputJsonValue}:{}),
        })),
        select:{id:true,position:true},
      });
      records.sort((a,b)=>a.position-b.position);
      const cells=batch.flatMap(({values},i)=>values.flatMap((value,c)=>
        value!==""?[{propertyId:columns[c].id,pageId:records[i].id,value:{text:value}}]:[]));
      if(cells.length)await tx.propertyValue.createMany({data:cells});
    }
    return page;
  },{timeout:30000,isolationLevel:"RepeatableRead"});
  if("id" in result)revalidatePath("/w","layout");
  return result;
}
