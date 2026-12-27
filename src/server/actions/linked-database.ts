"use server";

import { dataKey,liveFields } from "@/lib/visuals/live-chart";
import { inViewOrder } from "@/lib/view-order";
import { applyView,parseViewConfig, formatCell,type QueryProperty } from "@/lib/database-query";
import { requireUser } from "@/lib/auth";
import {
  canPerformWorkspaceAction,
  getWorkspaceAccess,
} from "@/lib/permissions";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import { prisma } from "@/lib/db";
import { guestReadablePageIds } from "@/lib/guest-access";
import { displayDatabase, attachedSourceIds } from "@/server/queries/database-display";
import { getDatabase, getWorkspaceMembers } from "@/server/queries";

export type LinkedDatabaseData = {
  databasePageId: string;
  title: string;
  icon: string | null;
  properties: { id: string; name: string; type: string; config: unknown }[];
  views: { id: string; name: string; type: string; config: unknown }[];
  rows: { id: string; title: string; icon: string | null; values: Record<string, unknown> }[];
  /** Whether this reader may write rows through the embed. */
  canEdit: boolean;
  /** The signed-in reader, for agent-stamped cells (VERIFICATION). */
  actingUserId: string;
  /** Workspace members offered by PEOPLE cells; empty without directory access. */
  members: { id: string; name: string }[];
  /** Relation targets keyed by property id, already scoped like the source view. */
  relations: Record<string, { id: string; title: string; icon: string | null }[]>;
};

/**
 * Workspace databases available to link.
 *
 * A guest only sees the databases inside their **read** scope (the pages shared
 * with them plus their subtree, ancestors excluded — see `guest-access.ts`).
 * Every other role keeps the whole workspace, exactly as before.
 */
export async function listDatabasesAction(
  workspaceId: string,
): Promise<{ id: string; title: string; icon: string | null }[]> {
  const user = await requireUser();
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access) return [];
  // A guest may only link a database they may read: workspace membership
  // alone says nothing about which pages were shared with them.
  const readable =
    access.role === "GUEST" ? await guestReadablePageIds(user.id, workspaceId) : null;
  return prisma.page.findMany({
    where: {
      workspaceId,
      type: "DATABASE",
      deletedAt: null, isArchived: false,
      ...(readable ? { id: { in: [...readable] } } : {}),
    },
    orderBy: { position: "asc" },
    select: { id: true, title: true, icon: true },
  });
}

/**
 * Read a linked database's schema + rows for an embedded (read-only) view.
 *
 * The scope check comes before the row query: a guest whose read scope does not
 * contain the database gets the same `Database not found.` as a guest asking
 * for an id that does not exist — a refusal must not confirm that the database
 * exists (no existence oracle), and an out-of-scope call must not read a
 * single row.
 */
export async function getLinkedDatabaseAction(
  databasePageId: string,
): Promise<LinkedDatabaseData | { error: string }> {
  const user = await requireUser();
  // The page's metadata is read first because the read scope is
  // workspace-scoped — the workspace can only be resolved from the page
  // itself. This select never touches the rows; the row query below runs
  // only after the scope check passed.
  const page = await prisma.page.findUnique({
    where: { id: databasePageId },
    select: {
      workspaceId: true,
      type: true,
      deletedAt:true,
      locked:true,
      title: true,
      icon: true,
      permissions: {
        where: { userId: user.id },
        select: { level: true },
        take: 1,
      },
    },
  });
  if (!page || page.deletedAt || page.type !== "DATABASE") return { error: "Database not found." };
  const access = await getWorkspaceAccess(user.id, page.workspaceId);
  // No membership at all is the same answer as "not in your scope": a refusal
  // must not confirm that the database exists (no existence oracle).
  if (!access) return { error: "Database not found." };

  // A guest's read scope answers both questions below: whether they may open
  // the requested database at all, and which relation *targets* of it may be
  // resolved. A shared row does not grant the database above it; a shared
  // parent page does grant the database below it. Every other role has no
  // scope (`null`) and keeps the whole workspace. Compute it once, so the two
  // checks cannot disagree.
  const readable =
    access.role === "GUEST"
      ? await guestReadablePageIds(user.id, page.workspaceId)
      : null;
  if (readable && !readable.has(databasePageId)) {
    return { error: "Database not found." };
  }

  // A row write is authorised by `createRowAction` / `setPropertyValueAction` /
  // `deleteRowAction` too; this only decides whether the embed *shows* the
  // affordances. A guest never gets them (page capabilities deny edit), and an
  // explicit READ/COMMENT page grant on the database denies them as well.
  const canEdit = !page.locked && pageCapabilitiesFromRelation(access.role, page.permissions).edit;
  const [database, memberRows] = await Promise.all([
    getDatabase(databasePageId, readable),
    // The directory is only read for a reader who can actually use the PEOPLE
    // picker, and only when their workspace role may see the directory.
    canEdit && canPerformWorkspaceAction(access.role, "viewMemberDirectory")
      ? getWorkspaceMembers(page.workspaceId)
      : Promise.resolve([]),
  ]);
  const relationData = database.relationData ?? {};
  return {
    databasePageId,
    title: page.title,
    icon: page.icon,
    properties: database.properties.map((property) => ({
      id: property.id,
      name: property.name,
      type: property.type,
      config: property.config ?? null,
    })),
    views: database.views.map((view) => ({
      id: view.id,
      name: view.name,
      type: view.type,
      config: view.config ?? null,
    })),
    rows: database.rows.map((row) => ({
      id: row.id,
      title: row.title,
      icon: row.icon,
      values: Object.fromEntries(row.propertyValues.map((value) => [value.propertyId, value.value])),
    })),
    canEdit,
    actingUserId: user.id,
    members: memberRows.map((member) => ({ id: member.id, name: member.name })),
    relations: Object.fromEntries(
      Object.entries(relationData).map(([propertyId, data]) => [
        propertyId,
        data.options.map((option) => ({
          id: option.id,
          title: option.title,
          icon: option.icon,
        })),
      ]),
    ),
  };
}

/** Never use an embed's saved title, workspace, or parent as authorization. */
async function inlineAccess(workspaceId:string,databasePageId:string){
  const denied={error:"Database not found."} as const;
  if(typeof workspaceId!=="string"||!workspaceId||typeof databasePageId!=="string"||!databasePageId)return denied;
  const user=await requireUser();
  const access=await getWorkspaceAccess(user.id,workspaceId);
  if(!access)return denied;
  const scope=access.role==="GUEST"?await guestReadablePageIds(user.id,workspaceId):null;
  if(scope && !scope.has(databasePageId))return denied;
  const page=await prisma.page.findUnique({
    where:{id:databasePageId,workspaceId,deletedAt:null,isArchived:false,type:"DATABASE"},
    select:{title:true,icon:true,locked:true,schemaLocked:true,
      permissions:{where:{userId:user.id},select:{level:true},take:1}},
  });
  if(!page)return denied;
  const capabilities=pageCapabilitiesFromRelation(access.role,page.permissions);
  if(!capabilities.read)return denied;
  return {page,user,scope,capabilities,access};
}

/** Project only the explicitly selected, displayable values for a local custom
 * block. Never include row ids, source HTML, links, user data or raw config. */
export async function customDataAction(workspaceId:string,databasePageId:string,fieldIds:string[]){
  if(!dataKey(databasePageId)||!Array.isArray(fieldIds)||fieldIds.length>24||!fieldIds.every(dataKey))return null;
  const auth=await inlineAccess(workspaceId,databasePageId);
  if("error" in auth)return null;
  const {scope,page}=auth;
  const props=await prisma.property.findMany({
    where:{databasePageId,type:{in:[...liveFields]}},
    orderBy:[{position:"asc"},{id:"asc"}],
    select:{id:true,name:true,type:true,config:true},
  });
  const fields=props.filter(p=>!(p.config && typeof p.config==="object" && "primary" in p.config && p.config.primary));
  const chosen=[...new Set(fieldIds)].flatMap(id=>{
    const field=fields.find(p=>p.id===id);
    return field?[field as QueryProperty]:[];
  });
  const rows=await prisma.page.findMany({
    where:{workspaceId,parentId:databasePageId,isArchived:false,deletedAt:null,...(scope?{id:{in:[...scope]}}:{})},
    orderBy:[{position:"asc"},{id:"asc"}],
    take:1001,
    select:{title:true,propertyValues:{
      where:{property:{databasePageId},propertyId:{in:chosen.map(field=>field.id)}},
      select:{propertyId:true,value:true},
    }},
  });
  const records:{title:string;values:string[]}[]=[];
  let budget=160000;
  for(const row of rows){
    const values=chosen.map(field=>{
      const value=formatCell(row.propertyValues.find(v=>v.propertyId===field.id)?.value,field);
      return typeof value==="string"?value:"";
    });
    const item={title:row.title,values};
    budget-=JSON.stringify(item).length;
    if(budget<0 || records.length===1000)break;
    records.push(item);
  }
  return {title:page.title,fields:fields.map(({id,name})=>({id,name})),columns:chosen.map(p=>p.name),
    records,partial:records.length<rows.length};
}

export async function getInlineSourceAction(workspaceId:string,databasePageId:string){
  const auth=await inlineAccess(workspaceId,databasePageId);
  if("error" in auth)return auth;
  const {page,scope,access,capabilities,user}=auth;
  const editable=capabilities.edit && !page.locked;
  const [sourceIds,database,databases,members]=await Promise.all([
    attachedSourceIds(databasePageId,workspaceId,scope),
    getDatabase(databasePageId,scope,{rowLimit:100}),
    prisma.page.findMany({
      where:{workspaceId,type:"DATABASE",deletedAt:null,isArchived:false,...(scope?{id:{in:[...scope]}}:{})},
      orderBy:{position:"asc"},select:{id:true,title:true,icon:true},
    }),
    editable && canPerformWorkspaceAction(access.role,"viewMemberDirectory") ? getWorkspaceMembers(workspaceId) : [],
  ]);
  return {
    title:page.title,icon:page.icon,
    data:{
      ...displayDatabase(database),sourceIds,manageSources:access.role!=="GUEST",databases, databasePageId, workspaceId, viewerId:user.id,
      members:members.map(({id,name})=>({id,name})),
      editable,canShare:capabilities.share,schemaLocked:page.schemaLocked,
    },
  };
}

/** A sidebar link grants no access. Resolve the saved view inside its
 * database, and apply the same filters and manual order as the full view. */
export async function sidebarViewRowsAction(workspaceId:string,databasePageId:string,viewId:string,limit:number) {
  if(typeof viewId!=="string"||!viewId||viewId.length>128||!Number.isInteger(limit)||limit<1||limit>100)
    return {error:"Invalid view."} as const;
  const permit=await inlineAccess(workspaceId,databasePageId);
  if("error" in permit)return permit;
  const view=await prisma.databaseView.findUnique({
    where:{id:viewId,databasePageId}, select:{type:true,config:true},
  });
  if(!view)return {error:"View not found."} as const;
  const config=parseViewConfig(view.config);
  const order=view.type==="GALLERY"?config.gallery?.order:config.itemOrder;
  if(!config.filterBuilder&&!config.filterTree&&!config.filters?.length&&!config.breakdown&&
     !config.sorts?.length&&!order?.length) {
    const items=await prisma.page.findMany({
      where:{workspaceId,parentId:databasePageId,deletedAt:null,...(permit.scope?{id:{in:[...permit.scope]}}:{})},
      select:{id:true,title:true,icon:true},orderBy:[{position:"asc"},{id:"asc"}],take:limit,
    });
    return {items};
  }
  const data=await getDatabase(databasePageId,permit.scope);
  const {rows}=applyView(data.rows,data.properties as unknown as QueryProperty[],config);
  return {items:(config.sorts?.length?rows:inViewOrder(rows,order)).slice(0,limit)
    .map(({id,title,icon})=>({id,title,icon}))};
}
