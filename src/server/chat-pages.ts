import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { BlockDoc, RichNode } from "@/lib/blocks";
import { conversationGroups, type Options } from "@/lib/chat-import/document";
import { ImportProblem, type Conversation } from "@/lib/chat-import/transcript";
import { MAX_PAGE_CONTENT_BYTES } from "@/lib/validation";
import { pageSearchText } from "@/lib/search";
import { prisma } from "@/lib/db";

const documentOf = (content: RichNode[]): BlockDoc => ({
  type: "doc",
  content,
});
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const envelope = bytes(documentOf([]));
const block = (node: RichNode): RichNode => ({
  ...node,
  attrs: { ...node.attrs, id: "blk_" + randomUUID() },
});
const measured = (nodes: RichNode[]) => ({
  nodes,
  size: nodes.reduce((n, node) => n + bytes(node) + 1, 0),
});
type Group = ReturnType<typeof measured>;

// Once a conversation needs multiple pages, leave space in each for
// normalizing the document in the editor and for the user's own notes.
const partSize = 1_600_000;
const maxExpanded = 24_000_000;

function splitText(node: RichNode): RichNode[] {
  if (node.type !== "text" || !node.text || node.text.length < 90_000)
    return [node];
  const parts: RichNode[] = [];
  for (let start = 0; start < node.text.length;) {
    let end = Math.min(start + 90_000, node.text.length);
    if (end < node.text.length) {
      const newline = node.text.lastIndexOf("\n", end - 1);
      if (newline > start + 72000) end = newline + 1;
      if (/[\uD800-\uDBFF]/.test(node.text[end - 1])) end--;
    }
    parts.push({ ...node, text: node.text.slice(start, end) });
    start = end;
  }
  return parts;
}

/** Split oversized prose and code at text boundaries. For a list or table
 * keep the complete items/rows. Never cut through a formula or a visual. */
function splitLargeBlock(node: RichNode): RichNode[] {
  if (bytes(node) < partSize - 256) return [node];
  if (!node.content?.length) throw new ImportProblem("large");
  const inline =
    node.type === "paragraph" ||
    node.type === "heading" ||
    node.type === "codeBlock";
  const grouped = [
    "bulletList",
    "orderedList",
    "taskList",
    "table",
    "blockquote",
  ].includes(node.type ?? "");
  if (!inline && !grouped) throw new ImportProblem("large");
  const result: RichNode[] = [];
  let content: RichNode[] = [];
  const empty = bytes({ ...node, content: [] }) + 256;
  let size = empty;
  const flush = () => {
    if (!content.length) return;
    result.push(block({ ...node, content }));
    content = [];
    size = empty;
  };
  for (const child of node.content) {
    for (const item of inline ? splitText(child) : [child]) {
      const cost = bytes(item) + 1;
      if (size + cost > partSize) flush();
      if (size + cost > partSize) throw new ImportProblem("large");
      content.push(item);
      size += cost;
    }
  }
  flush();
  return result;
}

/** Prefer whole question/answer exchanges. If one exchange alone is too
 * large, break between messages, then between blocks as a last resort. */
export function chatDocuments(
  chat: Conversation,
  options: Options,
): BlockDoc[] {
  const exchanges: Group[][] = [];
  let total = 0;
  for (const { content, separate } of conversationGroups(chat, options)) {
    if (separate || !exchanges.length) exchanges.push([]);
    const group = measured(content.map(block));
    total += group.size;
    if (total > maxExpanded) throw new ImportProblem("large");
    exchanges.at(-1)!.push(group);
  }
  if (!total) throw new ImportProblem("empty");
  if (total + envelope - 1 <= MAX_PAGE_CONTENT_BYTES) {
    return [documentOf(exchanges.flat(1).flatMap((group) => group.nodes))];
  }

  const docs: BlockDoc[] = [];
  let content: RichNode[] = [];
  let size = 0;
  function flush() {
    if (!content.length) return;
    docs.push(documentOf(content));
    content = [];
    size = 0;
  }
  function append(group: Group, separator = false) {
    if (size + group.size > partSize) flush();
    const skip =
      separator && !content.length && group.nodes[0]?.type === "horizontalRule";
    const nodes = skip ? group.nodes.slice(1) : group.nodes;
    content.push(...nodes);
    size += group.size - (skip ? bytes(group.nodes[0]) + 1 : 0);
  }
  let remaining = total;
  for (const [exchangeIndex, exchange] of exchanges.entries()) {
    const weight = exchange.reduce((sum, g) => sum + g.size, 0);
    // Prefer the nearest complete exchange to the average size of the
    // remaining parts. Recompute after each break so a short final part
    // does not get stranded behind a series of full pages.
    const unplaced = remaining + size;
    remaining -= weight;
    if (weight <= partSize) {
      const target = unplaced / Math.ceil(unplaced / partSize);
      if (size && size + weight / 2 > target) flush();
      append(
        { size: weight, nodes: exchange.flatMap((g) => g.nodes) },
        exchangeIndex > 0,
      );
      continue;
    }
    for (const [i, message] of exchange.entries()) {
      if (message.size <= partSize) {
        append(message, exchangeIndex > 0 && i === 0);
        continue;
      }
      flush();
      const nodes = message.nodes.slice(
        exchangeIndex > 0 &&
          i === 0 &&
          message.nodes[0]?.type === "horizontalRule"
          ? 1
          : 0,
      );
      const label =
        nodes[0]?.type === "heading" && nodes[0].attrs?.level === 2
          ? nodes.shift()
          : undefined;
      for (const node of nodes) {
        for (const part of splitLargeBlock(node)) {
          const piece = measured([part]);
          if (label && size + piece.size > partSize) flush();
          if (label && !content.length) append(measured([block(label)]));
          append(piece);
        }
      }
      if (label && !nodes.length) append(measured([label]));
    }
  }
  flush();
  if (
    !docs.length ||
    docs.length > 40 ||
    docs.some((doc) => bytes(doc) > MAX_PAGE_CONTENT_BYTES)
  )
    throw new ImportProblem("large");
  return docs;
}

type Writer = { workspaceId: string; createdById: string };

function pageData(
  actor: Writer,
  title: string,
  doc: BlockDoc,
  position: number,
) {
  return {
    ...actor,
    title,
    position,
    searchText: pageSearchText(title, doc),
    content: doc as unknown as Prisma.InputJsonValue,
  };
}

const select = { id: true, workspace: { select: { slug: true } } } as const;

export async function saveChatPages(
  actor: Writer,
  chat: Conversation,
  options: Options,
) {
  const docs = chatDocuments(chat, options);
  const last = await prisma.page.findFirst({
    where: { workspaceId: actor.workspaceId, parentId: null },
    orderBy: { position: "desc" },
    select: { position: true },
  });
  const position = (last?.position ?? 0) + 1000;
  if (docs.length === 1) {
    return prisma.page.create({
      data: pageData(actor, chat.title, docs[0], position),
      select,
    });
  }
  // No half-imported folders. The index is visible only once all pages,
  // their searchable text and real references are durable.
  return prisma.$transaction(
    async (tx) => {
      const index = await tx.page.create({
        data: { ...actor, title: chat.title, position },
        select,
      });
      const links: RichNode[] = [];
      for (const [i, doc] of docs.entries()) {
        const title = chat.title + " · " + (i + 1) + "/" + docs.length;
        const { id } = await tx.page.create({
          data: {
            ...pageData(actor, title, doc, (i + 1) * 1000),
            parentId: index.id,
          },
          select: { id: true },
        });
        links.push(
          block({
            type: "paragraph",
            content: [
              { type: "mention", attrs: { type: "page", id, label: title } },
            ],
          }),
        );
      }
      const doc = documentOf(links);
      await tx.page.update({
        where: { id: index.id, workspaceId: actor.workspaceId },
        data: {
          content: doc as unknown as Prisma.InputJsonValue,
          searchText: pageSearchText(chat.title, doc),
        },
      });
      return index;
    },
    { timeout: 30_000 },
  );
}
