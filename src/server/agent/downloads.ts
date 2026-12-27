import { prisma } from "@/lib/db";
import { stageDesktopDownload } from "@/server/local-download";
import { answerTable, tableExport } from "@/lib/assistant-table";
import { contentHashOf } from "@/lib/page-snapshots";
import { asObject, check, str, type Actor } from "./common";
import { exportName, formats, type Download } from "./exports";
import { z } from "zod";

const id = z.string().min(1).max(128);
export const requestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("download"), changeId: id }).strict(),
  z.object({kind:z.literal("recovery"),id:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
  z.object({
    kind: z.literal("table"), messageId: id, version: id, index: z.number().int().nonnegative(),
    rows: z.array(z.number().int().nonnegative()).min(1).max(6000),
  }).strict(),
]);
export type DownloadRequest = z.infer<typeof requestSchema>;
const inactive = "This file is no longer available.";

export async function savedDownload(owner: Actor, request: DownloadRequest) {
  const scope = { workspaceId: owner.workspaceId, createdById: owner.userId,
    workspace: { ownerId: owner.userId, members: { some: { userId: owner.userId, role: "OWNER" as const } } } };
  const thread = { select: { workspace: { select: { slug: true } } } };
  const source = { role: "assistant", userId: null, thread: scope };
  if(request.kind==="recovery"){
    const workspace=await prisma.workspace.findFirst({where:{id:owner.workspaceId,ownerId:owner.userId,
      members:{some:{userId:owner.userId,role:"OWNER"}}},select:{slug:true}});
    check(workspace,inactive);
    const {recoveryDownload}=await import("./file-recovery");
    const {name,bytes}=await recoveryDownload(owner,request.id);
    const {format}=exportName(name);
    return {slug:workspace.slug,file:{name,format,bytes}};
  }
  if (request.kind === "download") {
    const item = await prisma.agentChange.findFirst({
      where: { id: request.changeId, tool: "create_download", undoneAt: null, message: source },
      select: { label: true, patches: true, message: { select: { thread } } },
    });
    check(item && Array.isArray(item.patches) && item.patches.length === 1, inactive);
    const { format, name } = exportName(item.label);
    const patch = asObject(item.patches[0]);
    const data = str(patch.data);
    check(patch.kind === "download" && format === patch.format && data && data.length <= 4 * 1024 * 1024, inactive);
    const bytes = Buffer.from(data, "base64");
    check(bytes.length && bytes.toString("base64") === data, inactive);
    return { slug: item.message.thread.workspace.slug, file: { bytes, name, format } };
  }
  const message = await prisma.chatMessage.findFirst({
    where: { id: request.messageId, ...source }, select: { body: true, meta: true, thread },
  });
  check(message && asObject(message.meta).provider === "codex" && contentHashOf(message.body) === request.version, inactive);
  const data = answerTable(message.body, request.index);
  check(data && new Set(request.rows).size === request.rows.length && request.rows.every(i => Boolean(data.rows[i])), inactive);
  const base = data.title.replace(/[^\p{L}\p{N} _-]/gu, "").trim();
  const name = exportName((Array.from(base).slice(0, 40).join("") || "Table") + ".csv").name;
  const bytes = Buffer.from("\uFEFF" + tableExport(data, request.rows, ",") + "\r\n");
  check(bytes.length <= 3 * 1024 * 1024, "Download fewer rows together.");
  return { slug: message.thread.workspace.slug, file: { name, bytes, format: "csv" as const } };
}

/** The macOS shell consumes this short-lived file once on the same workspace
 * origin. The webview cannot name a source path or destination directory. */
export async function deliverDownload({ file, slug }: { file: Download; slug: string }, native: boolean) {
  if (!native) return { browser: { name: file.name, type: formats[file.format], data: file.bytes.toString("base64") } };
  const { token } = await stageDesktopDownload(file, slug);
  return { token };
}
