import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { docToMarkdown } from "@/lib/blocks";
import { markdownToDoc } from "@/lib/serialize";

type SourcePart = { node: PMNode; markdown: string };
export type PageSource = { doc: PMNode; text: string; parts: SourcePart[] };
export type SourceResult =
  | { action: "close" }
  | { action: "apply"; tr: Transaction }
  | { action: "error"; reason: "changed" | "rich" | "invalid" };

export function pageSource(doc: PMNode): PageSource {
  const parts: SourcePart[] = [];
  doc.forEach((node) => {
    const markdown = docToMarkdown({ content: [node.toJSON()] });
    // Give otherwise invisible atoms an address in the source. Their data
    // never leaves the original node or appears in a Markdown comment.
    const fallback = node.type.name === "paragraph" ? "" : "<!-- Jarvis: " + node.type.name + " -->";
    parts.push({ node, markdown: markdown || fallback });
  });
  return { doc, parts, text: parts.map(part => part.markdown).join("\n\n") };
}

const supported = new Set([
  "paragraph", "heading", "blockquote", "horizontalRule", "codeBlock", "blockMath",
  "bulletList", "orderedList", "taskList", "listItem", "taskItem", "indentGroup",
  "table", "tableRow", "tableHeader", "tableCell", "text", "inlineMath", "hardBreak",
]);
const supportedMarks = new Set(["bold", "italic", "strike", "code", "link"]);

function cannotRepresent(node: PMNode) {
  const attrs = node.attrs;
  return !supported.has(node.type.name) ||
    node.marks.some(mark => !supportedMarks.has(mark.type.name) ||
      (mark.type.name === "link" && (mark.attrs.class || mark.attrs.title))) ||
    attrs.colspan > 1 || attrs.rowspan > 1 || attrs.colwidth?.length > 0 ||
    !!(attrs.blockColor || attrs.backgroundColor || attrs.cellInk || attrs.fitToWidth || attrs.listFormat || attrs.textAlign);
}
function requiresRichEditor(node: PMNode) {
  let rich = cannotRepresent(node);
  if (rich) return true;
  node.descendants(child => {
    if (!rich && cannotRepresent(child)) rich = true;
    return !rich;
  });
  return rich;
}

/**
 * Compare the Markdown projections of whole blocks. A single X post, for
 * example, can project to several paragraphs. Reuse the original node for
 * that entire run, even if the user edits both sides of it. Never use ids
 * or arbitrary attributes supplied in the edited Markdown.
 */
export function editPageSource(state: EditorState, source: PageSource, draft: string): SourceResult {
  if (draft === source.text) return { action: "close" };
  if (!state.doc.eq(source.doc)) return { action: "error", reason: "changed" };
  try {
    const parsed = markdownToDoc(draft).content;
    const keys = parsed.map(node => JSON.stringify(node));
    const positions = new Map<string, number[]>();
    for (let i = keys.length - 1; i >= 0; i--) {
      const list = positions.get(keys[i]);
      if (list) list.push(i);
      else positions.set(keys[i], [i]);
    }
    // Reserve room for every protected block before matching ordinary text.
    // Otherwise a deleted paragraph with the same text as the first line of
    // a card can consume that line, making an intact card look edited.
    const blocks = source.parts.map(part => ({
      part,
      pattern: part.markdown ? markdownToDoc(part.markdown).content.map(item => JSON.stringify(item)) : [],
      limit: keys.length,
    }));
    const matches = (pattern: string[], at: number) => pattern.every((key, i) => keys[at + i] === key);
    let limit = keys.length;
    for (let i = blocks.length - 1; i >= 0; i--) {
      const block = blocks[i];
      block.limit = limit;
      if (!block.pattern.length || !requiresRichEditor(block.part.node)) continue;
      limit -= block.pattern.length;
      while (limit >= 0 && !matches(block.pattern, limit)) limit--;
      if (limit < 0) return { action: "error", reason: "rich" };
    }
    const tr = closeHistory(state.tr);
    let offset = 0;
    let from = 0;
    let previous: SourcePart[] = [];
    const appendChanges = (to: number) => {
      if (!previous.length && from === to) return;
      const before = Fragment.fromArray(previous.map(part => part.node));
      let nodes = parsed.slice(from, to).map(item => state.schema.nodeFromJSON(item));
      // Empty paragraphs generate no Markdown tokens. Leave them in place
      // on a neighbouring edit, but allow typing into an empty page.
      if (nodes.length === previous.filter(part => part.markdown).length) {
        let i = 0;
        nodes = previous.map(part => part.markdown ? nodes[i++] : part.node);
      }
      const after = Fragment.fromArray(nodes.map((node, index) => {
        node.check();
        const id = previous.length === nodes.length && previous[index].node.attrs.id;
        return id && id !== node.attrs.id && node.type.spec.attrs?.id
          ? node.type.create({ ...node.attrs, id }, node.content, node.marks)
          : node;
      }));
      if (!before.eq(after)) tr.replaceWith(offset, offset + before.size, after);
      offset += after.size;
      previous = [];
    };
    for (const { part, pattern, limit } of blocks) {
      if (!pattern.length) {
        previous.push(part);
        continue;
      }
      const indices = positions.get(pattern[0]) ?? [];
      while (indices.length && indices[indices.length - 1] < from) indices.pop();
      let start: number | undefined;
      for (let i = indices.length - 1; i >= 0; i--) {
        if (indices[i] + pattern.length > limit) break;
        if (matches(pattern, indices[i])) { start = indices[i]; break; }
      }
      if (start !== undefined) {
        appendChanges(start);
        offset += part.node.nodeSize;
        from = start + pattern.length;
      } else {
        previous.push(part);
      }
    }
    appendChanges(parsed.length);
    if (!tr.docChanged) return { action: "close" };
    tr.doc.check();
    return { action: "apply", tr };
  } catch {
    // A valid JSON object may still violate the live editor schema. Keep
    // the original document and the draft available for correction.
    return { action: "error", reason: "invalid" };
  }
}
