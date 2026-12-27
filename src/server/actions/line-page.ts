"use server";

import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { getWorkspaceAccess, canEditContent } from "@/lib/permissions";
import { assertEditableParent } from "@/lib/page-parent";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import { canonicalJson } from "@/lib/page-snapshots";
import { parsePageContent } from "@/lib/validation";
import { pageSearchText } from "@/lib/search";
import { isEmptyPageDocument } from "@/lib/empty-page";
import {
  readBody,
  transferChecksum,
  type DocumentBody,
} from "@/lib/block-transfer";
import {
  replaceLineWithPage,
  type LinePageReceipt,
  type LinePageRequest,
} from "@/lib/line-page";
import { dispatchWebhooks } from "@/lib/webhooks";
import { notifyPageUpdated } from "./notifications";

const id = z.string().min(1).max(160);
const base = z.object({
  parentId: id,
  destinationId: id.nullable().optional(),
  path: z.array(z.number().int().min(0)).min(1).max(64),
});
const schema = z.union([
  base.extend({ sourceHash: id }),
  base.extend({
    childId: id,
    versionId: z.string().min(1).max(1024),
    childRevision: z.string().datetime(),
    undo: z.boolean(),
  }),
]);
const denied = "You can’t create a subpage here.";
const stale = "This page or its subpage has changed. No edits were applied.";
const summary = "Turned a block into a subpage";
class Conflict extends Error {}
type Change = {
  body: DocumentBody;
  receipt: LinePageReceipt;
  before: string;
  after: string;
  title: string;
};

export async function lineToPageAction(
  workspaceId: string,
  input: LinePageRequest | LinePageReceipt,
): Promise<Change | { error: string }> {
  const current = await requireUser();
  const parsed = schema.safeParse(input);
  if (!parsed.success || !id.safeParse(workspaceId).success)
    return { error: denied };
  const data = parsed.data;
  const access = await getWorkspaceAccess(current.id, workspaceId);
  if (!access || !canEditContent(access.role)) return { error: denied };
  const { parentId, path, destinationId = parentId } = data;
  const parent = await assertEditableParent({
    workspaceId,
    parentId,
    userId: current.id,
    role: access.role,
  });
  if ("error" in parent || parent.parentId !== parentId)
    return { error: denied };
  const scope = {
    workspaceId,
    type: "PAGE" as const,
    isArchived: false,
    locked: false,
  };
  let result: Change;
  try {
    result = await prisma.$transaction(
      async (tx) => {
        const page = await tx.page.findFirst({
          where: { ...scope, id: parentId, deletedAt: null },
          select: {
            title: true,
            updatedAt: true,
            content: true,
            parent: { select: { deletedAt: true, type: true, locked: true } },
            permissions: {
              where: { userId: current.id },
              select: { level: true },
              take: 1,
            },
          },
        });
        if (
          !page ||
          page.parent?.deletedAt ||
          (page.parent?.type === "DATABASE" && page.parent.locked) ||
          !pageCapabilitiesFromRelation(access.role, page.permissions).edit
        )
          throw new Conflict(denied);
        // A destination branch may be read-only even for a member. Check it
        // again during undo and redo, in the same transaction as both writes.
        if (destinationId !== null && destinationId !== parentId) {
          const destination = await tx.page.findFirst({
            where: {
              workspaceId,
              id: destinationId,
              deletedAt: null,
              isArchived: false,
              locked: false,
            },
            select: {
              parent: { select: { deletedAt: true, type: true, locked: true } },
              permissions: {
                where: { userId: current.id },
                select: { level: true },
                take: 1,
              },
            },
          });
          if (
            !destination ||
            destination.parent?.deletedAt ||
            (destination.parent?.type === "DATABASE" &&
              destination.parent.locked) ||
            !pageCapabilitiesFromRelation(access.role, destination.permissions)
              .edit
          )
            throw new Conflict(denied);
        }
        const live = readBody(page.content);
        if (!live) throw new Conflict(stale);
        let initial = live;
        let child: { id: string; updatedAt: Date };
        const versionFor = (childId: string) =>
          ["line", childId, ...path].join("_") +
          (destinationId === parentId
            ? ""
            : destinationId === null
              ? "_root"
              : "_in_" + destinationId);
        const undo = "undo" in data && data.undo;
        if ("sourceHash" in data) {
          if (data.sourceHash !== transferChecksum(live))
            throw new Conflict(stale);
          const plan = replaceLineWithPage(live, path, "pending");
          if (!plan) throw new Conflict(stale);
          const last = await tx.page.findFirst({
            where: { workspaceId, parentId: destinationId },
            orderBy: { position: "desc" },
            select: { position: true },
          });
          child = await tx.page.create({
            data: {
              workspaceId,
              parentId: destinationId,
              createdById: current.id,
              position: (last?.position ?? 0) + 1000,
              title: plan.title,
              searchText: pageSearchText(plan.title, null),
            },
            select: { id: true, updatedAt: true },
          });
          // Bind this one history entry to the child and path. An unrelated
          // version or a client-provided copy of the old text cannot be used.
          await tx.pageVersion.create({
            data: {
              id: versionFor(child.id),
              pageId: parentId,
              title: page.title,
              content: page.content ?? undefined,
              createdById: current.id,
              summary,
            },
          });
        } else {
          if (data.versionId !== versionFor(data.childId))
            throw new Conflict(stale);
          const version = await tx.pageVersion.findFirst({
            where: {
              id: data.versionId,
              pageId: parentId,
              createdById: current.id,
              summary,
            },
            select: { content: true },
          });
          const before = version && readBody(version.content);
          if (!before) throw new Conflict(stale);
          initial = before;
          const revision = new Date(data.childRevision);
          const empty = {
            ...scope,
            id: data.childId,
            parentId: destinationId,
            createdById: current.id,
            updatedAt: revision,
            deletedAt: undo ? null : { not: null },
            children: { none: {} },
            comments: { none: {} },
            assets: { none: {} },
            shareLinks: { none: {} },
            permissions: { none: {} },
            favorites: { none: {} },
            followers: { none: {} },
            instructionFor: { none: {} },
            skillFor: { none: {} },
            chatThreads: { none: {} },
            versions: { none: {} },
          };
          const original = await tx.page.findFirst({
            where: empty,
            select: { title: true, content: true },
          });
          if (
            !original ||
            !isEmptyPageDocument(original.content) ||
            original.title !==
              replaceLineWithPage(initial, path, data.childId)?.title
          )
            throw new Conflict(stale);
          const now = new Date();
          const changed = await tx.page.updateMany({
            where: empty,
            data: { deletedAt: undo ? now : null, updatedAt: now },
          });
          if (changed.count !== 1) throw new Conflict(stale);
          child = { id: data.childId, updatedAt: now };
        }
        const plan = replaceLineWithPage(initial, path, child.id);
        if (!plan) throw new Conflict(stale);
        const normalize = (body: DocumentBody) => {
          const parsed = parsePageContent(JSON.stringify(body));
          if (!parsed.ok) throw new Conflict(parsed.error);
          return parsed.doc as DocumentBody;
        };
        const from = normalize(initial),
          to = normalize(plan.body);
        if (canonicalJson(live) !== canonicalJson(undo ? to : from))
          throw new Conflict(stale);
        const body = undo ? from : to;
        const content = body as Prisma.InputJsonValue;
        const update = await tx.page.updateMany({
          where: {
            ...scope,
            id: parentId,
            deletedAt: null,
            updatedAt: page.updatedAt,
            content: { equals: page.content ?? Prisma.AnyNull },
          },
          data: { content, searchText: pageSearchText(page.title, content) },
        });
        if (update.count !== 1) throw new Conflict(stale);
        return {
          title: plan.title,
          body,
          before: transferChecksum(from),
          after: transferChecksum(to),
          receipt: {
            parentId,
            ...(destinationId === parentId ? {} : { destinationId }),
            path,
            childId: child.id,
            versionId: versionFor(child.id),
            childRevision: child.updatedAt.toISOString(),
            undo: !undo,
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    return {
      error:
        error instanceof Conflict
          ? error.message
          : "Could not turn the block into a page. No edits were applied.",
    };
  }
  await Promise.allSettled([
    dispatchWebhooks(workspaceId, "page.updated", { pageId: parentId }),
    notifyPageUpdated(parentId),
    ...("sourceHash" in data
      ? [
          dispatchWebhooks(workspaceId, "page.created", {
            pageId: result.receipt.childId,
            type: "PAGE",
          }),
        ]
      : []),
  ]);
  // The transaction returns the complete document. The caller refreshes the
  // dynamic workspace tree once after a burst of undo/redo. Streaming a
  // second copy of the whole layout with every receipt lets the next edit
  // or a reload interrupt a still-open action response in WKWebView.
  return result;
}
