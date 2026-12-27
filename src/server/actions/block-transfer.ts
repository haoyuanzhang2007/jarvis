"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { getWorkspaceAccess, canEditContent } from "@/lib/permissions";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import { parsePageContent } from "@/lib/validation";
import { prosemirrorToText } from "@/lib/blocks";
import { pageSearchText } from "@/lib/search";
import {
  readBody, transferBlocks, transferChecksum, type DocumentBody, type TransferReceipt, type TransferRequest,
} from "@/lib/block-transfer";
import { logActivity } from "@/lib/activity";
import { dispatchWebhooks } from "@/lib/webhooks";
import { notifyPageUpdated } from "./notifications";

const id = z.string().min(1).max(160);
const version = z.object({ id, versionId: id, after: id });
const requestSchema = z.union([
  z.object({
    fromId: id, toId: id, sourceHash: id,
    first: z.number().int().min(0), count: z.number().int().positive(),
    path: z.array(z.number().int().min(0)).max(64),
  }),
  z.object({ from: version, to: version }),
]);
const denied = "Choose two editable pages in this workspace.";
const stale = "A page changed. Reopen it before moving blocks again.";
const versionSummary = "Moved blocks between pages";

type TransferResult =
  | { error: string }
  | {
      receipt: TransferReceipt;
      from: DocumentBody;
      to: DocumentBody;
      anchor?: string;
    };

class TransferError extends Error {}

export async function transferPageBlocksAction(
  workspaceId: string, input: TransferRequest | TransferReceipt,
): Promise<TransferResult> {
  const user = await requireUser();
  const request = requestSchema.safeParse(input);
  if (!request.success || !id.safeParse(workspaceId).success) return { error: denied };
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access || !canEditContent(access.role)) return { error: denied };
  const data = request.data;
  const fromId = "from" in data ? data.from.id : data.fromId;
  const toId = "to" in data ? data.to.id : data.toId;
  if (fromId === toId) return { error: denied };

  const scope = { workspaceId, type: "PAGE" as const, deletedAt: null, isArchived: false, locked: false };
  const pages = await prisma.page.findMany({
    where: { ...scope, id: { in: [fromId, toId] } },
    select: {
      id: true, content: true, title: true, updatedAt: true,
      permissions: { where: { userId: user.id }, select: { level: true }, take: 1 },
      parent: { select: { type: true, locked: true, deletedAt: true } },
    },
  });
  const source = pages.find(page => page.id === fromId);
  const target = pages.find(page => page.id === toId);
  if (!source || !target || pages.some(page =>
    !pageCapabilitiesFromRelation(access.role, page.permissions).edit ||
    page.parent?.deletedAt || (page.parent?.type === "DATABASE" && page.parent.locked)
  )) return { error: denied };

  const before = readBody(source.content);
  const destination = readBody(target.content);
  if (!before || !destination) return { error: "One of these pages cannot be edited." };

  let next: { from: DocumentBody; to: DocumentBody; anchor?: string };
  if ("from" in data) {
    // Undo/redo exchanges the same two bodies. A later edit to either one
    // invalidates the receipt instead of being overwritten by an old snapshot.
    if (data.from.after !== transferChecksum(before) || data.to.after !== transferChecksum(destination)) {
      return { error: stale };
    }
    const versions = await prisma.pageVersion.findMany({
      where: {
        createdById: user.id, summary: versionSummary,
        OR: [data.from, data.to].map(item => ({ id: item.versionId, pageId: item.id })),
      },
      select: { pageId: true, content: true },
    });
    const a = versions.find(item => item.pageId === fromId);
    const b = versions.find(item => item.pageId === toId);
    const from = a && readBody(a.content);
    const to = b && readBody(b.content);
    if (!from || !to) return { error: "The versions for this move are no longer available." };
    next = { from, to };
  } else {
    if (data.sourceHash !== transferChecksum(before)) return { error: stale };
    const plan = transferBlocks(before, destination, data, () => "blk_" + crypto.randomUUID());
    if (!plan) return { error: "Select the blocks again." };
    next = plan;
  }

  let receipt: TransferReceipt;
  try {
    receipt = await prisma.$transaction(async tx => {
      const save = async (page: typeof pages[number], doc: DocumentBody) => {
        const parsed = parsePageContent(JSON.stringify(doc));
        if (!parsed.ok) throw new TransferError(parsed.error);
        // Apply the same sanitized document in the open editor and the database.
        next[page.id === fromId ? "from" : "to"] = parsed.doc as DocumentBody;
        const content = parsed.doc as Prisma.InputJsonValue;
        const result = await tx.page.updateMany({
          where: {
            ...scope, id: page.id, updatedAt: page.updatedAt,
            content: { equals: page.content ?? Prisma.AnyNull },
          },
          data: { content, searchText: pageSearchText(page.title, content) },
        });
        if (result.count !== 1) throw new TransferError(stale);
        const saved = await tx.pageVersion.create({
          data: {
            pageId: page.id, createdById: user.id, title: page.title,
            content: page.content ?? undefined, summary: versionSummary,
            charDelta: prosemirrorToText(content).length - prosemirrorToText(page.content).length,
          },
          select: { id: true },
        });
        return {
          id: page.id, versionId: saved.id,
          before: transferChecksum(page.id === fromId ? before : destination),
          after: transferChecksum(parsed.doc as DocumentBody),
        };
      };
      // Consistent row ordering prevents two opposite moves deadlocking.
      if (fromId < toId) return { from: await save(source, next.from), to: await save(target, next.to) };
      return { to: await save(target, next.to), from: await save(source, next.from) };
    });
  } catch (error) {
    return { error: error instanceof TransferError ? error.message : "Could not save the move. Both pages are unchanged." };
  }

  await Promise.allSettled(pages.flatMap(page => [
    dispatchWebhooks(workspaceId, "page.updated", { pageId: page.id }),
    notifyPageUpdated(page.id),
    ...(page.parent?.type === "DATABASE" ? [logActivity({
      workspaceId, actorId: user.id, action: "row.edited", targetType: "page", targetId: page.id,
    })] : []),
  ]));
  revalidatePath("/w", "layout");
  return { ...next, receipt };
}
