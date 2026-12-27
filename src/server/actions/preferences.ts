"use server";

import { headers } from "next/headers";
import { localMode, localRequest } from "@/lib/local-mode";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { isLocale } from "@/lib/i18n";

export async function setLocaleAction(
  locale: string,
): Promise<{ ok: true } | { error: string }> {
  const user = await requireUser();
  if (!isLocale(locale)) return { error: "Unsupported locale." };
  await prisma.user.update({ where: { id: user.id }, data: { locale } });
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Update this signed-in local identity only. No caller-selected user id. */
export async function setLocalDisplayName(name: string, expected?:string) {
  const user = await requireUser();
  if (!localMode() || !localRequest(await headers()))
    return { error: "unavailable" } as const;
  const display = typeof name === "string" ? name.trim() : "";
  if (expected !== undefined && typeof expected !== "string")
    return { error: "invalid" } as const;
  if (!display || display.length > 80 || /\p{Cc}/u.test(display))
    return { error: "invalid" } as const;
  const changed=await prisma.user.updateMany({
    where:{id:user.id,name:expected??user.name},data:{name:display}
  });
  if(!changed.count)return {error:"stale"} as const;
  revalidatePath("/", "layout");
  return { ok: true } as const;
}

/** Store only a small, metadata-free portrait on the signed-in local user.
 * A failed conversion leaves the previous image alone. */
export async function setLocalPortrait(form: FormData|null) {
  if(!localMode()||!localRequest(await headers()))return {error:"unavailable"} as const;
  const user=await requireUser();
  let avatarUrl:string|null=null;
  if(form!==null){
    const file=form instanceof FormData?form.get("portrait"):null;
    if(!(file instanceof File)||!file.size||file.size>512*1024)return {error:"invalid"} as const;
    try{
      const sharp=(await import("sharp")).default;
      const input=sharp(Buffer.from(await file.arrayBuffer()),{limitInputPixels:1024*1024});
      const meta=await input.metadata();
      if(!["webp","jpeg","png"].includes(meta.format))return {error:"invalid"} as const;
      const data=await input.rotate().resize(128,128,{fit:"cover"}).webp({quality:78}).toBuffer();
      if(data.byteLength>28*1024)return {error:"invalid"} as const;
      avatarUrl="data:image/webp;base64,"+data.toString("base64");
    }catch{return {error:"invalid"} as const}
  }
  const changed=await prisma.user.updateMany({
    where:{id:user.id,avatarUrl:user.avatarUrl},data:{avatarUrl}
  });
  if(!changed.count)return {error:"stale"} as const;
  revalidatePath("/","layout");
  return {ok:true,avatarUrl} as const;
}
