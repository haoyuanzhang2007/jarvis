import type { PassageEdit } from "@/lib/discussion-moves";
import { z } from "zod";
import { contentHashOf } from "@/lib/page-snapshots";
import { docToMarkdown, type BlockDoc, type RichNode } from "@/lib/blocks";
import type { SelectionAnchor } from "@/lib/agent-selection";
import { asObject, check, str, type Args } from "./common";
import { documentOf, fromMarkdown } from "./documents";
import { tool } from "./catalog";

const index = z.number().int().min(0).max(2_000_000);
const point = z
  .object({ path: z.array(index).min(1).max(32), offset: index })
  .strict();
const schema = z
  .object({
    pageId: z.string().min(1).max(64),
    hash: z.string().min(1).max(128),
    range: z.discriminatedUnion("kind", [
      z
        .object({ kind: z.literal("blocks"), first: index, last: index, visualPath:z.array(index).min(1).max(31).optional() })
        .strict(),
      z.object({ kind: z.literal("text"), from: point, to: point }).strict(),
    ]),
  })
  .strict();
const stale =
  "That selection changed. Select the text again before asking the assistant.";
const inline = new Set(["text", "hardBreak", "mention", "inlineMath"]);
const writable = new Set(["paragraph", "heading", "codeBlock"]);

export const selectionTool = tool(
  "edit_selection",
  "Edit the exact text or blocks highlighted in the current page once. Use text for a plain phrase or sentence to preserve marks. Use markdown for math (including inline numbers) and complete blocks. Do not pass a page id, quote or wrapper text. Use edit_page for other edits.",
  "write:pages",
  {
    text: {
      type: "string",
      description: "Plain single-line replacement for selected text.",
      maxLength: 50000,
    },
    markdown: {
      type: "string",
      description: "Replacement in Markdown.",
      maxLength: 180000,
    },
  },
  [],
);

function splitRun(nodes: RichNode[], at: number) {
  const left: RichNode[] = [],
    right: RichNode[] = [];
  for (const node of nodes) {
    check(inline.has(str(node.type)), stale);
    const text = node.type === "text" ? str(node.text) : null;
    const length = text === null ? 1 : text.length;
    if (at <= 0) right.push(node);
    else if (at >= length) left.push(node);
    else {
      check(text && !/[\uDC00-\uDFFF]/.test(text.charAt(at)), stale);
      left.push({ ...node, text: text.slice(0, at) });
      right.push({ ...node, text: text.slice(at) });
    }
    at -= length;
  }
  check(at <= 0, stale);
  return [left, right];
}

function leaf(doc: BlockDoc, path: number[]) {
  let current: RichNode = doc;
  for (const i of path) {
    const next: RichNode | undefined = current.content?.[i];
    check(next, stale);
    current = next;
  }
  check(writable.has(str(current.type)), stale);
  return current;
}

function trim(node: RichNode, path: number[], at: number, before: boolean) {
  const children = node.content ?? [];
  if (!path.length) {
    check(writable.has(str(node.type)), stale);
    node.content = splitRun(children, at)[before ? 1 : 0];
    return;
  }
  const [index, ...rest] = path;
  check(children[index], stale);
  trim(children[index], rest, at, before);
  node.content = before ? children.slice(index) : children.slice(0, index + 1);
}

export type ResolvedSelection = SelectionAnchor & {
  first: number;
  last: number;
  canReplace: boolean;
};

// Resolve under a versioned root. Only a visual atom can be the target
// of this operation, never an arbitrary structural node or neighbouring tab.
function nestedVisual(root:RichNode,path:number[]){
  let el=root;
  for(const i of path) {
    const next:RichNode|undefined=el.content?.[i];
    check(next,stale);
    el=next;
  }
  check(el.type==="interactiveVisual",stale);
  return el;
}

function documentFor(content: unknown, hash: string): BlockDoc {
  check(
    asObject(content).type === "doc" &&
      Array.isArray(asObject(content).content) &&
      contentHashOf(content) === hash,
    stale,
  );
  return structuredClone(content) as BlockDoc;
}

export function resolveSelection(
  input: unknown,
  pageId: string,
  content: unknown,
) {
  const parsed = schema.safeParse(input);
  check(parsed.success && parsed.data.pageId === pageId, stale);
  const { range, hash } = parsed.data;
  const doc = documentFor(content, hash);
  const first = range.kind === "blocks" ? range.first : range.from.path[0];
  const last = range.kind === "blocks" ? range.last : range.to.path[0];
  check(first <= last && last < doc.content.length, stale);
  check(last - first < 200, "Select up to 200 blocks at a time.");
  const exact =
    range.kind === "blocks" ||
    range.from.path.join("/") === range.to.path.join("/") ||
    (range.from.path.length === 1 && range.to.path.length === 1);
  if (range.kind === "text") {
    const { from, to } = range;
    const diff = from.path.findIndex((n, i) => n !== to.path[i]);
    check(
      diff === -1
        ? from.path.length === to.path.length && from.offset < to.offset
        : from.path[diff] < to.path[diff],
      stale,
    );
    // Trim from the end first so both coordinates stay relative to the
    // original document. No client-supplied text is passed into the prompt.
    trim(doc.content[last], to.path.slice(1), to.offset, false);
    trim(doc.content[first], from.path.slice(1), from.offset, true);
  }
  const selected = doc.content.slice(first, last + 1);
  const path=range.kind==="blocks"?range.visualPath:undefined;
  if(path)check(first===last,stale);
  const text = docToMarkdown({ type: "doc", content: path ? [nestedVisual(selected[0],path)] : selected });
  return {
    anchor: {
      pageId,
      range,
      hash,
      first,
      last,
      canReplace: exact,
    } satisfies ResolvedSelection,
    context: {
      pageId,
      kind: range.kind,
      canReplace: exact,
      blockIds: selected.map(
        (node, i) => node.attrs?.id || "index_" + (first + i),
      ),
      markdown: text.slice(0, 12000),
      truncated: text.length > 12000,
    },
  };
}

function plainLength(nodes: readonly RichNode[]) {
  let size = 0;
  for (const node of nodes)
    size += node.text?.length ?? plainLength(node.content ?? []);
  return size;
}

/** ProseMirror offsets count atoms, comment spans count text only. */
function prefixLength(root: RichNode, path: number[], prefix: RichNode[]) {
  let from = plainLength(prefix);
  for (const index of path) {
    from += plainLength(root.content!.slice(0, index));
    root = root.content![index];
  }
  return from;
}

export function replaceSelection(
  content: unknown,
  anchor: ResolvedSelection,
  args: Args,
  record?: (edit: PassageEdit) => void,
) {
  const { range, first, last, hash } = anchor;
  const doc = documentFor(content, hash);
  check(
    anchor.canReplace,
    "Use edit_page to change nested blocks individually.",
  );
  const plain = typeof args.text === "string";
  check(
    plain !== (typeof args.markdown === "string"),
    "Provide exactly one of text and markdown.",
  );
  const text = plain ? str(args.text) : str(args.markdown);
  const nodes = doc.content;
  const a = nodes[first],
    b = nodes[last];
  const sameId = (added: RichNode, original: RichNode) => {
    if (original.attrs?.id)
      added.attrs = { ...added.attrs, id: original.attrs.id };
  };
  if (range.kind === "blocks") {
    check(
      !plain || !/[\r\n]/.test(text),
      "Use Markdown for multiple paragraphs.",
    );
    const added = text
      ? plain
        ? [{ type: "paragraph", content: [{ type: "text", text }] }]
        : fromMarkdown(text).content
      : [];
    const visual=range.visualPath ? nestedVisual(a,range.visualPath) : first===last && a.type==="interactiveVisual" ? a : undefined;
    if (range.visualPath || (visual?.attrs?.surface && added.length)) {
      check(first===last && visual && added.length===1 && added[0].type==="interactiveVisual",
        "Replace this visual with a single interactive fence.");
      const attrs=visual.attrs??{};
      // A new source can retain its local display mode. Private bindings are
      // never passed in from Markdown, nor copied onto a different node.
      visual.attrs={...added[0].attrs,...(attrs.id?{id:attrs.id}:{}),
        ...(attrs.surface?{surface:attrs.surface}:{}),
        ...(attrs.binding && added[0].attrs?.kind==="html"?{binding:attrs.binding}:{})};
      return documentOf(nodes);
    }
    if (added[0]) sameId(added[0], a);
    nodes.splice(first, last - first + 1, ...added);
    return documentOf(nodes);
  }

  const { from, to } = range;
  const start = leaf(doc, from.path),
    end = leaf(doc, to.path);
  const [prefix, remainder] = splitRun(start.content ?? [], from.offset);
  const suffix = splitRun(end.content ?? [], to.offset)[1];
  // For a single-line rewrite, retain the original runs on both sides of
  // the actual change. This preserves inline bold, links and code even when
  // a skill was invoked on a whole line instead of one word.
  if (
    plain &&
    start === end &&
    (start.type === "codeBlock" || !/[\r\n]/.test(text))
  ) {
    const rangeLength = to.offset - from.offset;
    const [middle] = splitRun(remainder, rangeLength);
    if (middle.every((n) => n.type === "text")) {
      const original = middle.map((n) => str(n.text)).join("");
      if (original === text) return doc;
      if (original)
        record?.({
          root: first,
          from: prefixLength(a, from.path.slice(1), prefix),
          find: original,
          text,
        });
      let left = 0,
        right = 0;
      const max = Math.min(original.length, text.length);
      while (left < max && original[left] === text[left]) left++;
      if (/[\uDC00-\uDFFF]/.test(original.charAt(left))) left--;
      while (
        right < max - left &&
        original[original.length - right - 1] === text[text.length - right - 1]
      )
        right++;
      if (/[\uDC00-\uDFFF]/.test(original.charAt(original.length - right)))
        right--;
      const [unchanged, rest] = splitRun(middle, left);
      const tail = splitRun(rest, original.length - left - right)[1];
      const marks = (rest[0] ?? unchanged.at(-1))?.marks;
      const updated = text.slice(left, text.length - right);
      const changed: RichNode[] = updated
        ? [{ type: "text", text: updated, ...(marks?.length && { marks }) }]
        : [];
      const combined: RichNode[] = [];
      for (const piece of [
        ...prefix,
        ...unchanged,
        ...changed,
        ...tail,
        ...suffix,
      ]) {
        const last = combined.at(-1);
        if (
          last?.type === "text" &&
          piece.type === "text" &&
          JSON.stringify(last.marks) === JSON.stringify(piece.marks)
        )
          last.text = str(last.text) + piece.text;
        else combined.push(piece);
      }
      start.content = combined;
      return documentOf(nodes);
    }
  }
  const marks = remainder[0]?.type === "text" ? remainder[0].marks : undefined;
  const inserted = !text
    ? []
    : plain
      ? [
          {
            type: "paragraph",
            content: [{ type: "text", text, ...(marks?.length && { marks }) }],
          },
        ]
      : fromMarkdown(text).content;
  if (
    start === end &&
    inserted.length <= 1 &&
    (!inserted.length || inserted[0].type === "paragraph")
  ) {
    check(
      !plain || start.type === "codeBlock" || !/[\r\n]/.test(text),
      "Use Markdown for multiple paragraphs.",
    );
    check(plain || start.type !== "codeBlock", "Use text to edit code.");
    start.content = [...prefix, ...(inserted[0]?.content ?? []), ...suffix];
    return documentOf(nodes);
  }
  check(
    from.path.length === 1 && to.path.length === 1,
    "Replace inline text only within a nested block.",
  );
  check(
    !plain || !/[\r\n]/.test(text),
    "Use Markdown for multiple paragraphs.",
  );
  const result: RichNode[] = [];
  if (start !== end && !inserted.length) {
    result.push({ ...a, content: [...prefix, ...suffix] });
  } else {
    if (prefix.length) {
      if (inserted[0]?.type === "paragraph") {
        inserted[0] = {
          ...a,
          content: [...prefix, ...(inserted[0].content ?? [])],
        };
      } else result.push({ ...a, content: prefix });
    }
    result.push(...inserted);
    if (suffix.length) {
      const tail = result.at(-1);
      if (
        tail &&
        (tail.type === "paragraph" ||
          (inserted.length === 1 && !!prefix.length && tail.type === a.type))
      ) {
        tail.content = [...(tail.content ?? []), ...suffix];
      } else result.push({ ...b, content: suffix });
    }
  }
  if (result[0]) sameId(result[0], a);
  if (result.length > 1 && a !== b) sameId(result[result.length - 1], b);
  nodes.splice(first, last - first + 1, ...result);
  return documentOf(nodes);
}
