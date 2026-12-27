"use server";

import { requireUser } from "@/lib/auth";
import { getWorkspaceAccess } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { customEmoji, type CustomEmoji } from "@/lib/custom-emoji";
import { emojiForShortcode } from "@/lib/emoji";

async function roleFor(workspaceId:string){
  if(typeof workspaceId!=="string"||!workspaceId||workspaceId.length>128)return null;
  return (await getWorkspaceAccess((await requireUser()).id,workspaceId))?.role;
}
export async function listEmojiAction(workspaceId:string){
  const role=await roleFor(workspaceId);
  if(!role||role==="GUEST")return {items:[],edit:false};
  const items=await prisma.workspaceEmoji.findMany({
    where:{workspaceId},orderBy:[{createdAt:"desc"},{name:"asc"}],
    select:{name:true,src:true},
  });
  return {items:items.filter(item=>customEmoji(item,workspaceId)),edit:role==="OWNER"};
}

export async function storeEmojiAction(workspaceId:string,input:CustomEmoji,expected?:CustomEmoji){
  const item=customEmoji(input,workspaceId);
  if(!item||await roleFor(workspaceId)!=="OWNER")return {error:"invalid"} as const;
  if(emojiForShortcode(item.name))return {error:"duplicate"} as const;
  const asset=await prisma.asset.findFirst({
    where:{url:item.src,mimeType:{in:["image/png","image/jpeg","image/webp","image/gif"]},size:{gt:0,lte:2*1024*1024}},
    select:{id:true},
  });
  if(!asset)return {error:"invalid"} as const;
  try{
    if(expected!==undefined){
      const prior=customEmoji(expected,workspaceId);
      if(!prior)return {error:"invalid"} as const;
      const changed=await prisma.workspaceEmoji.updateMany({
        where:{workspaceId,...prior},data:item,
      });
      if(changed.count!==1)return {error:"stale"} as const;
      return {item};
    }
    const saved=await prisma.workspaceEmoji.create({data:{workspaceId,...item},select:{src:true,name:true}});
    return {item:saved};
  }catch(error){
    if((error as {code?:unknown})?.code==="P2002")return {error:"duplicate"} as const;
    throw error;
  }
}

/** Removing a picker entry never deletes images embedded in old articles. */
export async function removeEmojiAction(workspaceId:string,input:CustomEmoji) {
  const item=customEmoji(input,workspaceId);
  if(!item||await roleFor(workspaceId)!=="OWNER")return false;
  const {count}=await prisma.workspaceEmoji.deleteMany({where:{workspaceId,...item}});
  return count===1;
}
