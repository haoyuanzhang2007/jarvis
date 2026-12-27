import { Prisma } from "@prisma/client";
import type { Block } from "@/lib/suggestions";
import { readReview, reviewText, type Decision, type ReviewSummary } from "@/lib/review-diff";
import { parsePageContent } from "@/lib/validation";

const maxBlocks = 20_000;
const maxSize = 4_500_000;

/** Validate the entire base before making any change. Truncating a block
 * here would cause Reject to silently drop unrelated content. */
export function normalizeSuggestionBase(value: unknown): Block[] | null {
  if (!Array.isArray(value) || !value.length || value.length > maxBlocks) return null;
  const ids = new Set<string>();
  const blocks: Block[] = [];
  let size = 0;
  try {
    for (const item of value) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const { id, type, text, json } = item;
      if (typeof id !== "string" || !id.trim() || id.length > 120 || ids.has(id)) return null;
      if (type !== undefined && (typeof type !== "string" || !type || type.length > 64)) return null;
      if (text !== undefined && typeof text !== "string") return null;
      if (json !== undefined && typeof json !== "string") return null;
      ids.add(id);
      size += id.length + (type?.length || 0) + (text?.length || 0) + (json?.length || 0);
      if (size > maxSize) return null;
      const block: Block = { id };
      if (type !== undefined) block.type = type;
      if (text !== undefined) block.text = text;
      if (json !== undefined) {
        const node = JSON.parse(json);
        if (!node || node.type !== type || !type || node.type === "doc" || node.type === "text") return null;
        if (node.attrs?.id && node.attrs.id !== id && !id.startsWith("sug-")) return null;
        const result = parsePageContent({ type: "doc", content: [node] });
        if (!result.ok) return null;
        block.json = JSON.stringify((result.doc as {content: unknown[]}).content[0]);
      }
      blocks.push(block);
    }
  } catch {
    return null;
  }
  return blocks;
}

export type ReviewSync = {
  changes: ReviewSummary[];
  decisions: { key: string; outcome: Decision }[];
  revision: string | null;
  paused: boolean;
  zh: boolean;
};

export function validateSync(input: ReviewSync) {
  if (!input || !Array.isArray(input.changes) || !Array.isArray(input.decisions) ||
      input.changes.length > maxBlocks || input.decisions.length > maxBlocks ||
      typeof input.paused !== "boolean" || typeof input.zh !== "boolean" ||
      !(input.revision === null || typeof input.revision === "string")) return null;
  const changes = new Map<string, ReviewSummary>();
  for (const raw of input.changes) {
    const change = readReview(raw);
    if (!change || change.decision || changes.has(change.key)) return null;
    changes.set(change.key, change);
  }
  const decisions = new Map<string, Decision>();
  for (const entry of input.decisions) {
    if (!entry || typeof entry.key !== "string" ||
        !["accepted", "rejected", "withdrawn"].includes(entry.outcome)) return null;
    decisions.set(entry.key, entry.outcome);
  }
  return { changes, decisions, revision: input.revision, paused: input.paused, zh: input.zh };
}

/** The session and its comment roots move together. Replies, reactions and
 * agent jobs keep their original comment id through edits and resolution. */
export async function syncReviewSession(
  tx: Prisma.TransactionClient, pageId: string, authorId: string, base: Block[] | null,
  sync: NonNullable<ReturnType<typeof validateSync>>,
) {
  const pages = await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "Page" WHERE "id" = ${pageId}
    AND "deletedAt" IS NULL AND "locked" = false FOR UPDATE`;
  if (!pages.length) return { error: "Page is unavailable for editing." } as const;
  const old = await tx.pageSuggestionSession.findUnique({
    where: { pageId }, select: { updatedAt: true },
  });
  if ((old?.updatedAt.toISOString() ?? null) !== sync.revision)
    return { error: "Suggestions changed in another window. Reload to review them." } as const;
  const { changes, decisions, paused, zh } = sync;
  const roots = await tx.comment.findMany({
    where: { pageId, parentId: null, resolved: false, suggestion: { not: Prisma.DbNull } },
    select: { id: true, suggestion: true },
  });
  let changed = false;
  const active = new Set<string>();
  for (const row of roots) {
    const old = readReview(row.suggestion);
    if (!old || old.decision) continue;
    const next = changes.get(old.key);
    if (next) {
      active.add(next.key);
      if (old.added === next.added && old.removed === next.removed && old.kind === next.kind) continue;
      await tx.comment.update({
        where: { id: row.id },
        data: { body: reviewText(next, zh), suggestion: next },
      });
    } else {
      await tx.comment.update({
        where: { id: row.id },
        data: { resolved: true, suggestion: { ...old, decision: decisions.get(old.key) ?? "withdrawn" } },
      });
    }
    changed = true;
  }
  const create = [...changes.values()].filter(edit => !active.has(edit.key));
  if (create.length) {
    await tx.comment.createMany({
      data: create.map(suggestion => ({
        pageId, authorId, body: reviewText(suggestion, zh), suggestion,
        blockId: suggestion.blockId,
      })),
    });
    changed = true;
  }
  let revision: string | null = null;
  if (base) {
    const saved = await tx.pageSuggestionSession.upsert({
      where: { pageId },
      create: { pageId, base, tracking: !paused },
      update: { base, tracking: !paused },
      select: { updatedAt: true },
    });
    revision = saved.updatedAt.toISOString();
  } else if (old) {
    await tx.pageSuggestionSession.deleteMany({ where: { pageId } });
  }
  return { ok: true, changed, revision } as const;
}
