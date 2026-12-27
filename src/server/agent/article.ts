import { docToMarkdown, type RichNode } from "@/lib/blocks";
import { docToMarkdownFidelity } from "@/lib/markdown-fidelity";
import { visualText } from "@/lib/visuals/spec";
import { blockKeys, childScope, locate } from "./child-blocks";
import { check, str } from "./common";

const inner = new Set([
  "columns",
  "column",
  "indentGroup",
  "toggle",
  "callout",
  "blockquote",
  "taskList",
  "orderedList",
  "bulletList",
  "table",
]);
function placeholder(text: string): RichNode {
  return {
    type: "paragraph",
    content: [{ type: "text", text: "[" + text + "]" }],
  };
}

// Put the words being edited in context without spending the window on the
// source code of every custom block, a data URL or a user's recorded values.
// The same offsets/IDs remain available in detailed mode when needed.
function articleNode(n: RichNode): RichNode {
  if (n.type === "interactiveVisual")
    return placeholder(visualText(n.attrs) || "Interactive visual");
  if (
    [
      "image",
      "animatedImage",
      "pdfPreview",
      "video",
      "mediaSlot",
      "embed",
      "file",
      "bookmark",
    ].includes(str(n.type))
  ) {
    const fields = [
      n.type,
      str(n.attrs?.alt) || str(n.attrs?.title),
      str(n.attrs?.caption),
    ].filter(Boolean);
    return placeholder(fields.join(" · ").slice(0, 1200));
  }
  if (n.type === "text" && n.marks) return { type: "text", text: n.text };
  if (n.content?.length) return { ...n, content: n.content.map(articleNode) };
  return n;
}
function render(node: RichNode) {
  const doc = { type: "doc", content: [articleNode(node)] };
  return inner.has(node.type ?? "")
    ? docToMarkdownFidelity(doc)
    : docToMarkdown(doc, { inlineMarks: false });
}

function cutBefore(text: string, end: number) {
  return end > 0 && /[\uDC00-\uDFFF]/.test(text.charAt(end)) ? end - 1 : end;
}

export function readArticle(
  content: unknown,
  offset = 0,
  charOffset = 0,
  parentBlockId?: string,
) {
  const roots = (content as RichNode | null)?.content ?? [];
  check(Array.isArray(roots), "This page cannot be read as blocks.");
  const { nodes, path } =
    parentBlockId === undefined
      ? { nodes: roots, path: [] }
      : childScope(locate(roots, parentBlockId));
  check(
    Number.isSafeInteger(offset) && offset >= 0 && offset <= nodes.length,
    "Invalid article offset.",
  );
  check(
    Number.isSafeInteger(charOffset) &&
      charOffset >= 0 &&
      (!charOffset || offset < nodes.length),
    "Invalid character offset.",
  );
  const id = blockKeys(roots, path);
  const blocks: { blockId: string; text: string; type?: string }[] = [];
  let remaining = 25_000;
  const result = (
    nextOffset: number | null,
    nextCharOffset: number | null = null,
  ) => ({
    mode: "article",
    offset,
    blocks,
    totalBlocks: nodes.length,
    nextOffset,
    nextCharOffset,
    ...(nextOffset === null
      ? {}
      : {
          continueWith: {
            mode: "article",
            offset: nextOffset,
            ...(nextCharOffset ? { charOffset: nextCharOffset } : {}),
            ...(parentBlockId ? { parentBlockId } : {}),
          },
        }),
  });
  for (let i = offset; i < nodes.length; i++) {
    if (remaining < 256 || blocks.length === 400) return result(i);
    const node = nodes[i],
      blockId = id(i);
    const text = render(node),
      start = i === offset ? charOffset : 0;
    check(
      start <= text.length && start === cutBefore(text, start),
      "Use the returned article continuation.",
    );
    const make = (end: number) => ({
      blockId,
      text: text.slice(start, end),
      ...(node.type === "paragraph" ? {} : { type: node.type }),
    });
    let end = cutBefore(text, Math.min(text.length, start + remaining));
    let block = make(end);
    let size = JSON.stringify(block).length + 1;
    if (size > remaining || end < text.length) {
      if (blocks.length) return result(i);
      while (size > remaining) {
        end = cutBefore(text, start + Math.floor((end - start) / 2));
        check(end > start, "Cannot read this block. Try mode=blocks.");
        block = make(end);
        size = JSON.stringify(block).length + 1;
      }
    }
    remaining -= size;
    blocks.push(block);
    if (end < text.length) return result(i, end);
  }
  return result(null);
}
