import type { JSONContent } from "@tiptap/core";
import { moveBlocks, type BlockPage } from "./block-move";
import { isEmptyPageDocument } from "./empty-page";
import { contentHashOf } from "./page-snapshots";

/** Child indexes of the list or document, then a contiguous run in that parent. */
export type TransferRange = { path: number[]; first: number; count: number };
export type TransferRequest = TransferRange & { fromId: string; toId: string; sourceHash: string };
export type TransferVersion = { id: string; versionId: string; before: string; after: string };
export type TransferReceipt = { from: TransferVersion; to: TransferVersion };
export type DocumentBody = JSONContent & { type: "doc"; content: JSONContent[] };

export function readBody(value: unknown): DocumentBody | null {
  if (value == null) return { type: "doc", content: [{ type: "paragraph" }] };
  const body = value as JSONContent;
  if (body.type !== "doc" || !Array.isArray(body.content) ||
      body.content.some(node => !node || typeof node.type !== "string")) return null;
  return body as DocumentBody;
}

/** The page writer stores type + content, dropping editor-only root attrs. */
export function transferChecksum(doc: DocumentBody) {
  return contentHashOf({ type: doc.type, content: doc.content });
}

function takeRun(body: DocumentBody, { first, count, path }: TransferRange) {
  if (!Array.isArray(path) || path.length > 64 || !Number.isInteger(first) || first < 0 ||
      !Number.isInteger(count) || count < 1) return null;
  let parent: JSONContent = body;
  let outer: JSONContent | null = null;
  for (const step of path) {
    if (!Number.isInteger(step) || step < 0 || !parent.content?.[step]) return null;
    outer = parent;
    parent = parent.content[step];
  }
  if (!parent.content || first + count > parent.content.length) return null;
  const list = ["bulletList", "orderedList", "taskList"].includes(parent.type ?? "");
  const hasTitle=parent.type==="indentGroup" || (parent.type==="toggle" && parent.attrs?.titleFirst);
  if (hasTitle && first===0) return null;
  if (outer && !list && !["tableCell", "tableHeader", "column", "indentGroup", "toggle"].includes(parent.type ?? "")) return null;

  if (list && first === 0 && count === parent.content.length) {
    // Moving the final item also removes the empty list wrapper.
    if (!outer?.content) return null;
    const [whole] = outer.content.splice(path[path.length - 1], 1);
    if (!outer.content.length) outer.content.push({ type: "paragraph" });
    return [whole];
  }
  const run = parent.content.splice(first, count);
  if (parent.type === "indentGroup" && parent.content.length === 1 && outer?.content) {
    // The sole remaining title owns the group's old anchor.
    const [title] = parent.content;
    outer.content[path[path.length-1]] = { ...title, attrs: { ...title.attrs, id:parent.attrs?.id ?? title.attrs?.id } };
  }
  if (!parent.content.length) parent.content.push({ type: "paragraph" });
  if (!list) return run;

  const attrs = { ...parent.attrs };
  delete attrs.id;
  if (parent.type === "orderedList") attrs.start = Number(attrs.start ?? 1) + first;
  return [{ ...parent, attrs, content: run }];
}

function linkBlocks(
  nodes: JSONContent[], fromId: string, toId: string, moved: ReadonlyMap<string, string>, location: "from" | "to" | "run",
) {
  for (const node of nodes) {
    const attrs = node.attrs;
    if (node.type === "mention" && attrs?.type === "block" && typeof attrs.id === "string") {
      const local = attrs.pageId === fromId || (!attrs.pageId && location !== "to");
      const next = local && moved.get(attrs.id);
      if (next) {
        attrs.id = next;
        attrs.pageId = location === "from" ? toId : null;
      } else if (location === "run" && local) attrs.pageId = fromId;
    }
    if (node.content) linkBlocks(node.content, fromId, toId, moved, location);
  }
}

/** Move only blocks from the persisted source. No client-provided body can
 * overwrite the destination. Keep ProseMirror attributes, marks and nested nodes. */
export function transferBlocks(
  source: DocumentBody, destination: DocumentBody, request: TransferRequest, newId: () => string,
) {
  const { fromId, toId } = request;
  if (fromId === toId) return null;
  const from = structuredClone(source);
  const to = structuredClone(destination);
  const run = takeRun(from, request);
  if (!run?.length) return null;
  const projected = (id: string, nodes: JSONContent[]): BlockPage => ({
    id, blocks: nodes.map(node => ({
      type: node.type!,
      id: typeof node.attrs?.id === "string" && node.attrs.id ? node.attrs.id : newId(),
    })),
  });
  const before = projected(fromId, run);
  if (new Set(before.blocks.map(node => node.id)).size !== run.length) return null;
  const blank = isEmptyPageDocument(to);
  const target = projected(toId, blank ? [] : to.content);
  const moved = moveBlocks({ from: before, to: target }, {
    indices: run.map((_, i) => i), targetIndex: target.blocks.length,
  }, { idFactory: newId });
  const ids = new Map<string, string>();
  run.forEach((node, i) => {
    const original = before.blocks[i].id;
    const id = moved.idMap.get(original) ?? original;
    ids.set(original, id);
    node.attrs = { ...node.attrs, id };
  });
  linkBlocks(from.content, fromId, toId, ids, "from");
  linkBlocks(to.content, fromId, toId, ids, "to");
  linkBlocks(run, fromId, toId, ids, "run");
  to.content = blank ? run : [...to.content, ...run];
  // Match StarterKit's trailingNode before producing the receipt. Otherwise
  // merely opening a moved heading/list inserts a paragraph, saves a version,
  // and makes a valid two-page undo look like a conflicting edit.
  for (const doc of [from, to]) {
    if (doc.content.at(-1)?.type !== "paragraph") {
      doc.content.push({ type: "paragraph", attrs: { id: newId() } });
    }
  }
  return { from, to, anchor: run[0].attrs!.id as string };
}
