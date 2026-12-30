import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { Selection, type EditorState } from "@tiptap/pm/state";
import { blockToTipTap, markdownToTipTap, parseMarkdown, type Block } from "@/lib/markdown";
import { isList } from "./list-edit";
import { replacesBlocks } from "./block-target";
import { continueAfterBlock } from "./line-edit";

/** When a closed slice replaces a blank paragraph, a link to that block
 * should still land on the first pasted block. Never duplicate its id. */
export function retainPasteAnchor(target: PMNode, first: PMNode) {
  const id = target.attrs.id;
  if (!id || target.type.name !== "paragraph" || target.content.size ||
      !first.isBlock || !first.type.spec.attrs?.id) return first;
  return first.type.create({ ...first.attrs, id }, first.content, first.marks);
}

/** An ordinary multiline paste into an empty paragraph can carry an outline
 * even when the clipboard has no HTML. Leave prose, code and TSV alone. */
export function pasteListText(state: EditorState, raw: string) {
  const { $from, empty } = state.selection;
  const blocks = replacesBlocks(state.selection);
  if (!blocks && (!empty || $from.parent.type.name !== "paragraph" || $from.parent.content.size))
    return null;
  if (/!\[|\[\[page:/i.test(raw)) return null;
  const lines = raw.trimEnd().split(/\r\n?|\n/);
  const marker = /^[ \t]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/;
  if (
    lines.length < 2 ||
    !marker.test(lines[0]) ||
    // Allow indented continuations, including hard breaks. Reject TSV before
    // parsing and keep the all-list check below for any trailing prose.
    lines.some((line) => line.replace(marker, "").trimStart().includes("\t"))
  )
    return null;
  let nodes: PMNode[];
  try {
    nodes = markdownToTipTap(raw).map((json) =>
      state.schema.nodeFromJSON(json),
    );
    if (!nodes.length || !nodes.every(isList)) return null;
    nodes.forEach((node) => node.check());
  } catch {
    // A compact schema may lack a mark or an inline atom. Keep the raw text.
    return null;
  }
  return insertBlocks(state, nodes);
}

// Ordinary Markdown export flattens quotes. The editor should keep a quote
// editable, and should never activate media or a visual from plain text.
function clipboardBlock(block: Block): ReturnType<typeof blockToTipTap> {
  if (block.type === "quote") {
    const content = block.blocks.flatMap(clipboardBlock);
    return [{ type: "blockquote", attrs: { size: block.size }, content }];
  }
  if ((block.type === "heading" && block.level > 3) ||
      (block.type === "code" && block.incomplete) || block.type === "image" ||
      (block.type === "table" && (block.header.length < 2 ||
        (block.rows.length + 1) * block.header.length > 10000 ||
        block.rows.some(row => row.length !== block.header.length))))
    throw new Error("Unsupported clipboard block");
  const nodes = blockToTipTap(block);
  if (block.type === "code" && nodes[0]?.type !== "codeBlock")
    throw new Error("Specialized fences require explicit import");
  return nodes;
}

/** Require a complete fenced block, a Markdown table or a heading with
 * another structural marker. A single '#' line may just be a comment. */
export function pasteMarkdownText(state: EditorState, raw: string) {
  const { $from, empty } = state.selection;
  if (!replacesBlocks(state.selection) &&
      (!empty || $from.depth !== 1 || $from.parent.type.name !== "paragraph" || $from.parent.content.size))
    return null;
  if (raw.length > 65536 || !/[\r\n]/.test(raw) || /!\[|\[\[page:|\t/i.test(raw) ||
      !/^(?:#{1,3} +\S| *`{3}| *~{3}| *(?:\| *)?:?-{2,}:? *\|)/m.test(raw))
    return null;
  let nodes: PMNode[];
  try {
    const blocks = parseMarkdown(raw);
    const structured = blocks.filter(block => block.type !== "paragraph");
    if (!structured.some(block => block.type === "table" || block.type === "code") &&
        !(structured.length > 1 && structured.some(block => block.type === "heading")))
      return null;
    nodes = blocks.flatMap(clipboardBlock).map(json => state.schema.nodeFromJSON(json));
    if (!nodes.length) return null;
    nodes.forEach(node => node.check());
  } catch {
    // Preserve all raw text if even one block cannot be represented.
    return null;
  }
  return insertBlocks(state, nodes);
}

function insertBlocks(state: EditorState, nodes: PMNode[]) {
  const { $from, $to } = state.selection;
  const blocks = replacesBlocks(state.selection);
  if (!blocks) nodes[0] = retainPasteAnchor($from.parent, nodes[0]);
  let content = Fragment.fromArray(nodes);
  let from = blocks ? $from.pos : $from.before(),
    to = blocks ? $to.pos : $from.after();
  if (!blocks && ["listItem", "taskItem"].includes($from.node(-1).type.name)) {
    if (
      $from.node(-1).childCount !== 1 ||
      nodes.length !== 1 ||
      $from.node(-2).type !== nodes[0].type
    )
      return null;
    content = nodes[0].content;
    from = $from.before(-1);
    to = $from.after(-1);
  }
  const start = state.doc.resolve(from);
  if (!start.parent.canReplace(start.index(), state.doc.resolve(to).index(), content))
    return null;
  const tr = closeHistory(state.tr).replaceWith(from, to, content);
  const end = from + content.size;
  const last = content.lastChild!;
  if (["table", "horizontalRule", "blockMath"].includes(last.type.name))
    continueAfterBlock(tr, end - last.nodeSize);
  else
    tr.setSelection(Selection.near(tr.doc.resolve(end), -1));
  // Markdown already resolved all URLs. A second plain-text paste pass
  // would replace an explicit target with an address used as its label.
  return tr
    .setMeta("paste", true)
    .setMeta("preventAutolink", true)
    .scrollIntoView();
}
