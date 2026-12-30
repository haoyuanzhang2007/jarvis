import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { RichNode } from "@/lib/blocks";
import { prisma } from "@/lib/db";
import { pageSearchText } from "@/lib/search";
import { parsePageContent } from "@/lib/validation";
import { xPostLink } from "@/lib/x-post";
import { videoLabels } from "@/lib/x-post/parse";
import { loadMissingClips } from "../x-post/load";
import { AssetBatch } from "../agent/asset-batch";
import type { Actor } from "../agent/common";
import { lock, shelf } from "./pages";
import { ShelfError } from "./parse";

// Replace only the importer-generated link, never a new user's paragraph or
// the rest of the saved document. A quote has its own source ID.
export function missingClip(
  doc: RichNode,
): { content: RichNode[]; index: number; postId: string } | undefined {
  for (const block of doc.content ?? []) {
    if (block.type !== "xPost" || !block.content) continue;
    const link = xPostLink(block.attrs?.url);
    if (!link) continue;
    const index = block.content.findIndex((p) => {
      if (p.type !== "paragraph" || p.content?.length !== 1) return false;
      const line = p.content[0];
      return (
        line.type === "text" &&
        videoLabels.some((label) => label === line.text) &&
        line.marks?.some(
          (m) => m.type === "link" && xPostLink(m.attrs?.href)?.id === link.id,
        )
      );
    });
    if (index >= 0) return { content: block.content, index, postId: link.id };
    const nested = missingClip(block);
    if (nested) return nested;
  }
}

export async function saveMissingVideo(
  actor: Actor,
  id: string,
  version: string,
  signal: AbortSignal,
) {
  const { workspaceId } = actor;
  const s = await shelf(prisma, workspaceId);
  if (!s || s.root.locked) throw new ShelfError("locked");
  const target = {
    where: {
      id,
      workspaceId,
      parentId: s.root.id,
      type: "PAGE" as const,
      deletedAt: null,
      isArchived: false,
      locked: false,
      updatedAt: new Date(version),
    },
  };
  const row = await prisma.page.findFirst({
    ...target,
    select: { title: true, content: true },
  });
  if (!row?.content) throw new ShelfError("stale");
  const slot = missingClip(row.content as RichNode);
  if (!slot) throw new ShelfError("stale");
  const clips = await loadMissingClips(slot.postId, signal).catch(() => []);
  if (!clips.length) throw new ShelfError("video");
  const batch = new AssetBatch(actor);
  let committed = false;
  try {
    await prisma.$transaction(
      async (tx) => {
        await lock(tx, actor);
        const live = await shelf(tx, workspaceId);
        if (!live || live.root.locked || live.root.id !== s.root.id)
          throw new ShelfError("locked");
        for (const clip of clips) {
          signal.throwIfAborted();
          const file = await batch.copy(
            tx,
            id,
            clip.name,
            clip.bytes,
            clip.ext,
            clip.mime,
          );
          clip.target.attrs = {
            ...clip.target.attrs,
            src: file.url,
            id: "blk_" + randomUUID(),
          };
        }
        slot.content.splice(slot.index, 1, ...clips.map((c) => c.target));
        const parsed = parsePageContent(JSON.stringify(row.content));
        if (!parsed.ok) throw new ShelfError("large");
        const [index] = await tx.$queryRaw<
          { summary: string }[]
        >`SELECT summary FROM "ShelfSearchIndex" WHERE "pageId"=${id}`;
        const saved = await tx.page.updateMany({
          ...target,
          data: {
            content: parsed.doc as Prisma.InputJsonValue,
            searchText: pageSearchText(row.title, parsed.doc),
          },
        });
        if (!saved.count) throw new ShelfError("stale");
        // The only text replaced is the stock link. Keep the existing synopsis.
        if (index)
          await tx.$executeRaw`INSERT INTO "ShelfSearchIndex" ("pageId",summary) VALUES (${id},${index.summary}) ON CONFLICT ("pageId") DO NOTHING`;
        signal.throwIfAborted();
      },
      { timeout: 20000 },
    );
    committed = true;
  } finally {
    await batch.finish(committed);
  }
}
