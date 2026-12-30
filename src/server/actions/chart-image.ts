"use server";

import { supportsDesktopServices } from "@/lib/desktop-host";
import { headers } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { localMode, localRequest } from "@/lib/local-mode";
import { stageDesktopDownload } from "@/server/local-download";
import { chartFileName, MAX_CHART_BYTES, validChartImage } from "@/server/chart-image";

/** Local print/export bridge only. The client cannot choose paths, workspace
 * slugs or filenames. The database and chart must belong to this owner. */
export async function stageChartImageAction(databaseId:string, viewId:string, kind:"png"|"svg", input:FormData) {
  const no = {error:"Could not prepare this chart for download."};
  if (!supportsDesktopServices() || !localMode() || !localRequest(await headers()) ||
    ![databaseId,viewId].every(s=>typeof s==="string" && /^[\w-]{1,128}$/.test(s)) ||
    !(input instanceof FormData) || (kind!=="png" && kind!=="svg")) return no;
  const file = input.get("chart");
  if (!(file instanceof Blob) || !file.size || file.size>MAX_CHART_BYTES) return no;
  const user = await getCurrentUser();
  if (!user) return no;
  const view = await prisma.databaseView.findFirst({
    where: {id:viewId, databasePageId:databaseId, type:"CHART",databasePage:{
      deletedAt:null, type:"DATABASE",workspace:{ownerId:user.id,members:{some:{userId:user.id,role:"OWNER"}}},
    }},
    select:{name:true,databasePage:{select:{workspace:{select:{slug:true}}}}},
  });
  if (!view) return no;
  try {
    const bytes=Buffer.from(await file.arrayBuffer());
    if (!validChartImage(bytes,kind)) return no;
    return await stageDesktopDownload({name:chartFileName(view.name,kind),bytes},view.databasePage.workspace.slug);
  } catch { return no; }
}
