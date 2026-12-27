import { randomUUID } from "node:crypto";
import type { Page } from "@prisma/client";
import { docToMarkdown, type RichNode } from "@/lib/blocks";
import { readBody, transferBlocks, transferChecksum } from "@/lib/block-transfer";
import { isEmptyPageDocument } from "@/lib/empty-page";
import { check, editable, json, str, changePreview } from "./common";
import { blockKeys, checkSlot, locate,sameLevel } from "./child-blocks";
import { documentOf } from "./documents";
import type { Writer } from "./journal";
import { checkPage, patchPage } from "./pages";

const newId = () => "blk_" + randomUUID();
const contentOf = (page: Page) => {
  check(page.type === "PAGE", "Choose a regular page or database row.");
  const doc = readBody(page.content);
  check(doc, "Cannot read this page.");
  return doc;
};

/** The destination is an existing page. Use the editor's transfer engine to
 * remap block links, including links left behind in the source document. */
export const transfer: Writer = async (j, args) => {
  const source = await editable(j.tx, j.run, str(args.pageId));
  const target = await editable(j.tx, j.run, str(args.toPageId));
  check(source.id !== target.id, "Use move_block to reorder this page.");
  checkPage(j.run, source, true);
  checkPage(j.run, target);
  const from = contentOf(source);
  const to = contentOf(target);
  const sourceBlock=locate(from.content,str(args.blockId));
  const first=sourceBlock.at;
  const last=sameLevel(from.content,sourceBlock,args.lastBlockId);
  check(first <= last && last - first < 200, "Select 1–200 consecutive blocks in their original order.");
  const next = transferBlocks(from, to, {
    fromId: source.id, toId: target.id, path: sourceBlock.path, first, count: last - first + 1, sourceHash: transferChecksum(from),
  }, newId);
  check(next, "Unable to move these blocks. Check their ids.");
  const save = (page: Page, nodes: RichNode[]) => patchPage(j, page, { content: json(documentOf(nodes)) });
  // Consistent ordering with an editor move running at the same time.
  for (const page of [source, target].sort((a, b) => a.id < b.id ? -1 : 1)) {
    await save(page, (page === source ? next.from : next.to).content);
  }
  const markdown = docToMarkdown({ type: "doc", content: sourceBlock.nodes.slice(first, last + 1) }, { inlineMarks: false });
  return {
    pageId: target.id, label: target.title || "Untitled",
    source: { id: source.id, title: source.title || "Untitled" },
    preview: changePreview("", markdown),
    result: { fromId: source.id, toId: target.id, moved: last - first + 1, anchor: next.anchor },
  };
};

/** Insert a real mention with a server-resolved id and title, never an
 * unverified link or a copied string. Supports backlinks and rename tracking. */
export const linkPage: Writer = async (j, args) => {
  const page = await editable(j.tx, j.run, str(args.pageId));
  checkPage(j.run, page, Boolean(args.blockId));
  const reference = await j.tx.page.findFirst({
    where: { id: str(args.targetId), workspaceId: j.run.workspaceId, deletedAt: null },
    select: { id: true, title: true },
  });
  check(reference && reference.id !== page.id, "Choose another page in this workspace.");
  const doc = contentOf(page);
  const nodes: RichNode[] = isEmptyPageDocument(doc) ? [] : structuredClone(doc.content);
  const anchor=args.blockId?locate(nodes,str(args.blockId)):null;
  const index=anchor?anchor.at+1:nodes.length;
  if(anchor)checkSlot(anchor,index);
  const label = reference.title || "Untitled";
  const prefix = str(args.prefix);
  check(!/[\r\n]/.test(prefix) && prefix.length < 500, "Provide a single line of text before the mention.");
  const blockId = newId();
  (anchor?.nodes??nodes).splice(index, 0, {
    type: "paragraph", attrs: { id: blockId },
    content: [
      ...(prefix ? [{ type: "text", text: prefix }] : []),
      { type: "mention", attrs: { type: "page", id: reference.id, label } },
    ],
  });
  await patchPage(j, page, { content: json(documentOf(nodes)) });
  return {
    pageId: page.id, label: page.title || "Untitled", preview: changePreview("", prefix + "@" + label),
    result: { pageId: page.id, targetId: reference.id, blockId:blockKeys(nodes,anchor?.path??[])(index) },
  };
};
