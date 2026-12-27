import { trackAnchorMoves } from "../discussions/anchor-moves";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AgentChange } from "@/lib/agent-changes";
import { suggestionPosition, suggestionState } from "@/lib/agent-suggestions";
import { parseDecision } from "@/lib/codex-routing";
import { prisma } from "@/lib/db";
import {
  type Actor,
  type AgentRun,
  type Args,
  asObject,
  check,
  editable,
  fingerprint,
  json,
  ownedThread,
  required,
  str,
} from "./common";
import { documentOf, original } from "./documents";
import { appendReceipt, recordPatch } from "./journal";
import { checkPage, patchPage } from "./pages";
import { linesPreview } from "./preview";
import { revisePassages } from "./revise-passages";

const phrase = z
  .string()
  .max(4000)
  .refine((value) => !value.includes("\0"));
const passage = z
  .object({
    blockId: z.string().min(1).max(512).optional(),
    find: phrase,
    text: phrase,
    reason: z.string().trim().max(320).optional(),
  })
  .strict();
const stored = passage.extend({
  id: z.string().uuid(),
  pageId: z.string().min(1).max(256),
  title: z.string().max(500),
  blockId: z.string().min(1).max(512),
  sourceId: z.string().min(1).max(512).optional(),
  root: z.number().int().nonnegative(),
  from: z.number().int().nonnegative(),
  version: z.string().length(64),
  appliedVersion: z.string().length(64).optional(),
  status: z.enum(["pending", "dismissed", "accepted"]),
  step: z.number().int().nonnegative().optional(),
});
const savedList = z.array(stored).min(1).max(24);
export type StoredSuggestion = z.infer<typeof stored>;

const selectPassage = ({ blockId, find, text }: z.infer<typeof passage>) => ({
  blockId,
  find,
  text,
});

/** Keep proposals in this turn until it finishes successfully. Reading and
 * proposing cannot alter the document, permissions, drafts or history. */
export async function suggestEdits(run: AgentRun, args: Args) {
  check(
    run.suggestions && !run.changes.length,
    "Use a suggestion turn to propose edits.",
  );
  const pageId = required(args.pageId, "pageId");
  const parsed = z.array(passage).min(1).max(24).safeParse(args.passages);
  check(
    parsed.success,
    "Supply 1–24 passages as {find,text,blockId?,reason?}.",
  );
  const page = await editable(prisma, run, pageId);
  check(page.type === "PAGE", "Choose a document with text.");
  checkPage(run, page, true);
  const previous = run.suggestions;
  check(
    previous.length + parsed.data.length <= 24,
    "Review up to 24 edits per answer.",
  );
  check(
    [...previous, ...parsed.data].reduce(
      (n, x) => n + x.find.length + x.text.length,
      0,
    ) <= 40000,
    "This proposal is too long. Use shorter passages.",
  );
  const version = fingerprint(page.content);
  const nodes = original(page.content);
  const group = previous.filter((x) => x.pageId === pageId);
  check(
    group.every((x) => x.version === version),
    "The page changed during review. Start a new request.",
  );
  const added: StoredSuggestion[] = parsed.data.map((item) => {
    check(
      item.find.trim() && item.find !== item.text,
      "Choose an exact phrase that needs a change.",
    );
    return {
      ...item,
      sourceId: item.blockId,
      id: randomUUID(),
      pageId,
      title: page.title.slice(0, 500),
      version,
      root: -1,
      from: -1,
      blockId: "",
      status: "pending",
    };
  });
  const all = [...group, ...added];
  const updated = revisePassages(
    nodes,
    all.map((x) => selectPassage({ ...x, blockId: x.sourceId })),
    {
      onMatch: (index, { root, from }) => {
        const item = all[index];
        if (index < group.length) return;
        item.root = root;
        item.from = from;
        item.blockId = str(nodes[root].attrs?.id) || "index_" + root;
      },
    },
  );
  // Validate all the edits together against the editor size and schema limits.
  documentOf(updated);
  check(
    savedList.safeParse(all).success,
    "The original passage is unavailable.",
  );
  const firstPage = new Set([...previous, ...added].map((x) => x.pageId));
  run.suggestions = [...firstPage].flatMap((id) =>
    id === pageId
      ? all.sort((a, b) => a.root - b.root || a.from - b.from)
      : previous.filter((x) => x.pageId === id),
  );
  return {
    title: page.title,
    proposed: added.length,
    total: run.suggestions.length,
    saved: false,
    note: "The app will show these edits for individual acceptance. The page remains unchanged.",
  };
}

const inputSchema = z
  .object({
    threadId: z.string().min(1).max(128),
    messageId: z.string().min(1).max(128),
    ids: z.array(z.string().uuid()).min(1).max(24),
    action: z.enum(["accept", "dismiss"]),
  })
  .strict();

export async function reviewSuggestions(owner: Actor, input: unknown) {
  const parsed = inputSchema.safeParse(input);
  check(parsed.success, "Choose a saved suggestion.");
  const { threadId, messageId, ids, action } = parsed.data;
  return prisma.$transaction(
    async (tx) => {
      await ownedThread(tx, owner, threadId, false);
      const message = await tx.chatMessage.findFirst({
        where: { id: messageId, threadId, role: "assistant", userId: null },
        select: {
          meta: true,
          changes: {
            orderBy: { step: "asc" },
            select: { id: true, step: true, undoneAt: true },
          },
        },
      });
      check(message, "This answer is unavailable.");
      const meta = asObject(message.meta);
      const saved = savedList.safeParse(meta.suggestions);
      check(
        meta.provider === "codex" && !meta.interrupted && saved.success,
        "Choose a completed suggestion.",
      );
      const suggestions = saved.data;
      const changes: AgentChange[] = Array.isArray(meta.changes)
        ? meta.changes
        : [];
      check(
        message.changes.length === changes.length &&
          message.changes.every(
            (row, index) =>
              index === row.step &&
              row.id === changes[index]?.id &&
              !!row.undoneAt === !!changes[index]?.undone,
          ),
        "This review changed. Reopen the answer.",
      );
      const selected = suggestions.filter((item) => ids.includes(item.id));
      check(
        selected.length === ids.length &&
          selected.every((x) => x.status === "pending"),
        "This suggestion has already been reviewed.",
      );
      const pageId = selected[0].pageId;
      check(
        selected.every((item) => item.pageId === pageId),
        "Choose edits for one page at a time.",
      );
      if (action === "dismiss") {
        for (const item of selected) item.status = "dismissed";
        await tx.chatMessage.update({
          where: { id: messageId },
          data: { meta: json({ ...meta, suggestions }) },
        });
        return { pageId, suggestions, changes };
      }
      check(changes.length < 50, "Start another review for further changes.");
      const page = await editable(tx, owner, pageId);
      const applied = suggestions
        .filter(
          (item) =>
            item.pageId === pageId &&
            suggestionState(item, changes) === "accepted",
        )
        .sort((a, b) => (b.step ?? 0) - (a.step ?? 0));
      const expected = applied.length
        ? applied[0].appliedVersion
        : selected[0].version;
      check(
        page.type === "PAGE" && expected === fingerprint(page.content),
        "The page changed after these suggestions were made. Ask for a new review.",
      );
      const nodes = original(page.content);
      const positions = selected.map((item) =>
        suggestionPosition(item, suggestions, changes),
      );
      const revised = revisePassages(
        nodes,
        selected.map(({ find, text }) => ({ find, text })),
        { expected: positions },
      );
      const content = documentOf(revised);
      const patches: NonNullable<ReturnType<typeof recordPatch>>[] = [];
      const updated = await patchPage(
        {
          tx,
          run: {
            ...owner,
            messageId,
            model: str(meta.model),
            decision: parseDecision(meta.decision),
            assistantName: str(meta.assistantName),
            changes,
          },
          record(kind, before, after) {
            const patch = recordPatch(kind, before, after);
            if (patch) patches.push(patch);
          },
        },
        page,
        { content: json(content) },
      );
      check(patches.length === 1, "No changes to apply.");
      const after = fingerprint(updated.content);
      for (const item of selected) {
        item.status = "accepted";
        item.step = changes.length;
        item.appliedVersion = after;
      }
      const change = await appendReceipt(
        tx,
        messageId,
        changes.length,
        "accept_edits",
        {
          pageId,
          label: page.title || "Untitled",
          verb: "accept_edits",
          preview: linesPreview(
            selected.map((x) => x.find).join("\n"),
            selected.map((x) => x.text).join("\n"),
          ),
        },
        patches,
        { ...meta, suggestions },
        changes,
      );
      await trackAnchorMoves(tx, change.id, {
        pageId,
        before: page.content,
        after: updated.content,
        edits: selected.map(({ find, text }, index) => ({
          ...positions[index],
          find,
          text,
        })),
      });
      return { pageId, suggestions, changes: [...changes, change] };
    },
    { isolationLevel: "Serializable", timeout: 25000 },
  );
}
