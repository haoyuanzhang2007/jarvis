import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import {
  NodeSelection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { blockTypesByDigit } from "@/lib/block-type-keys";
import type { MaybeRange } from "@/lib/block-selection";
import {
  visibleBlockSelection,
  selectedBlocks,
  type BlockRun,
} from "./block-commands";
import { unwrapToggle } from "./toggle-edit";
import { separateEdit } from "./edit-history";

export const digitForBlock = (label: string) =>
  blockTypesByDigit.findIndex(([name]) => name === label);

const lists = new Set(["taskList", "bulletList", "orderedList"]);
const listForKey: Record<number, string> = {
  4: "taskList",
  5: "bulletList",
  6: "orderedList",
};
const isList = (node: PMNode) => lists.has(node.type.name);

type Row = {
  title: PMNode;
  tail: readonly PMNode[];
  id: unknown;
  checked?: boolean;
};

function lines(
  node: PMNode,
  first = 0,
  last = node.childCount - 1,
): Row[] | null {
  if (node.isTextblock) return [{ title: node, tail: [], id: node.attrs.id }];
  if (!isList(node)) return null;
  const result: Row[] = [];
  for (let index = first; index <= last; index++) {
    const row = node.child(index),
      title = row.firstChild;
    if (!title?.isTextblock) return null;
    result.push({
      title,
      tail: row.content.content.slice(1),
      id:
        (index === 0 ? node.attrs.id : null) ?? row.attrs.id ?? title.attrs.id,
      checked: row.attrs.checked,
    });
  }
  return result;
}

function selectionRun(tr: Transaction): BlockRun | null {
  const { $from, $to } = tr.selection;
  const range = $from.blockRange($to);
  if (!range) return null;
  let { parent, start: from, end: to, startIndex: first, endIndex } = range;
  // A list row includes its nested children even when only its title is selected.
  if (
    $from.depth >= 3 &&
    $from.index(-1) === 0 &&
    isList($from.node(-2)) &&
    $from.sameParent($to)
  ) {
    parent = $from.node(-2);
    first = $from.index(-2);
    endIndex = first + 1;
    from = $from.before(-1);
    to = $from.after(-1);
  }
  return {
    parent,
    from,
    to,
    first,
    last: endIndex - 1,
    nodes: parent.content.content.slice(first, endIndex),
  };
}

/** Construct the entire replacement before dispatch. An unsupported inline
 * atom in the last line must leave every preceding line untouched. */
function makeRows(rows: Row[], digit: number, language?: string) {
  const schema = rows[0].title.type.schema;
  const { nodes } = schema;
  const list = listForKey[digit];
  const output: PMNode[] = [];
  const anchors: number[] = [];
  let offset = 0;
  for (const { title, tail, id, checked } of rows) {
    if (list || digit === 7) {
      const item =
        nodes[list ? (digit === 4 ? "taskItem" : "listItem") : "toggle"];
      if (!item || !nodes.paragraph?.validContent(title.content)) return null;
      const paragraph = nodes.paragraph.create(
        { ...title.attrs, id: null },
        title.content,
      );
      const content = Fragment.fromArray([paragraph, ...tail]);
      if (!item.validContent(content)) return null;
      const attrs = list
        ? { id: offset === 0 ? null : id, checked }
        : { id, open: true, titleFirst: true };
      const next = item.create(attrs, content);
      anchors.push(offset + (list ? 3 : 2));
      output.push(next);
      offset += next.nodeSize;
      continue;
    }
    const kind =
      digit === 0
        ? nodes.paragraph
        : digit === 8
          ? nodes.codeBlock
          : nodes.heading;
    if (!kind) return null;
    let content = title.content;
    if (digit === 8 && title.type !== kind) {
      if (content.content.some((n) => !n.isText && n.type.name !== "hardBreak"))
        return null;
      const text = title.textBetween(0, content.size, "", "\n");
      content = text ? Fragment.from(schema.text(text)) : Fragment.empty;
    }
    if (!kind.validContent(content)) return null;
    const attrs = {
      ...title.attrs,
      id,
      ...(digit === 8 && title.type !== kind && language ? { language } : {}),
      ...(kind === nodes.heading ? { level: digit, toggleHeading: null } : {}),
    };
    let next = kind.create(attrs, content);
    if (tail.length && nodes.indentGroup) {
      const children = Fragment.fromArray([
        kind.create({ ...attrs, id: null }, content),
        ...tail,
      ]);
      if (!nodes.indentGroup.validContent(children)) return null;
      next = nodes.indentGroup.create({ id }, children);
      anchors.push(offset + 2);
      output.push(next);
    } else {
      anchors.push(offset + 1);
      output.push(next, ...tail);
      for (const child of tail) offset += child.nodeSize;
    }
    offset += next.nodeSize;
  }
  if (!list) return { output, anchors };
  const content = Fragment.fromArray(output);
  if (!nodes[list]?.validContent(content)) return null;
  return { output: [nodes[list].create({ id: rows[0].id }, content)], anchors };
}

/** Numeric shortcuts, slash commands and menus share one undoable conversion.
 * A partial numbered list keeps the numbering on either side of the slice. */
export function turnBlock(
  tr: Transaction,
  digit: number,
  explicit?: BlockRun,
  language?: string,
): boolean {
  if (!Number.isInteger(digit) || digit < 0 || digit > 8) return false;
  // A quick first keystroke should not undo the format with the text.
  // In Notion a code conversion and its first burst of typing are one edit.
  if (digit === 8) closeHistory(tr);
  else separateEdit(tr);
  if (!explicit) {
    if (tr.selection instanceof NodeSelection && tr.selection.node.isTextblock)
      tr.setSelection(TextSelection.create(tr.doc, tr.selection.from + 1));
    const visible = visibleBlockSelection(tr.selection);
    if (visible !== tr.selection) tr.setSelection(visible);
    const wasToggle = unwrapToggle(tr);
    if (wasToggle && digit === 7) return true;
  }
  const run = explicit ?? selectionRun(tr);
  if (!run || !run.nodes.length || tr.doc.nodeAt(run.from) !== run.nodes[0])
    return false;
  const { parent, first, last, from, to } = run;
  const pos = tr.doc.resolve(from);
  if (
    pos.parent !== parent ||
    pos.index() !== first ||
    pos.posAtIndex(last + 1) !== to
  )
    return false;
  const prefix: PMNode[] = [],
    suffix: PMNode[] = [],
    rows: Row[] = [];
  let start = from,
    end = to;
  if (isList(parent)) {
    if (parent.type.name === listForKey[digit]) return true;
    const selected = lines(parent, first, last);
    if (!selected) return false;
    rows.push(...selected);
    start = pos.before();
    end = pos.after();
    if (first > 0)
      prefix.push(
        parent.copy(Fragment.fromArray(parent.content.content.slice(0, first))),
      );
    if (last + 1 < parent.childCount)
      suffix.push(
        parent.type.create(
          {
            ...parent.attrs,
            id: null,
            start: Number(parent.attrs.start ?? 1) + last + 1,
          },
          Fragment.fromArray(parent.content.content.slice(last + 1)),
        ),
      );
  } else {
    if (run.nodes.length === 1 && run.nodes[0].type.name === listForKey[digit])
      return true;
    for (const node of run.nodes) {
      const selected = lines(node);
      if (!selected) return false;
      rows.push(...selected);
    }
  }
  if (!rows.length) return false;
  // A parent and its children remain two levels even if a list wrapper
  // could technically contain all their rows.
  const separateTitle =
    parent.type.name === "indentGroup" &&
    first === 0 &&
    last > 0 &&
    !!listForKey[digit];
  const title = separateTitle ? makeRows(rows.slice(0, 1), digit) : null;
  const made = makeRows(separateTitle ? rows.slice(1) : rows, digit, language);
  if (separateTitle) {
    if (!title || !made) return false;
    made.anchors = [
      ...title.anchors,
      ...made.anchors.map((at) => at + title.output[0].nodeSize),
    ];
    made.output.unshift(...title.output);
  }
  if (!made) return false;
  const replacement = Fragment.fromArray([
    ...prefix,
    ...made.output,
    ...suffix,
  ]);
  const a = tr.doc.resolve(start),
    b = tr.doc.resolve(end);
  if (
    a.parent !== b.parent ||
    !a.parent.canReplace(a.index(), b.index(), replacement)
  )
    return false;
  const { $from, $to, anchor, head } = tr.selection;
  const captured = !explicit && tr.selection instanceof TextSelection;
  const collapsed =
    tr.selection instanceof NodeSelection &&
    run.nodes.length === 1 &&
    rows.length === 1;
  const begin = start + (prefix[0]?.nodeSize ?? 0);
  const low =
    begin +
    made.anchors[0] +
    (captured && $from.parent === rows[0].title ? $from.parentOffset : 0);
  const tail = rows[rows.length - 1].title;
  const high =
    begin +
    made.anchors[rows.length - 1] +
    (captured && $to.parent === tail ? $to.parentOffset : tail.content.size);
  if (!tr.doc.slice(start, end).content.eq(replacement))
    tr.replaceWith(start, end, replacement);
  const reverse = captured && anchor > head;
  tr.setSelection(
    TextSelection.create(
      tr.doc,
      reverse ? high : low,
      reverse || collapsed ? low : high,
    ),
  );
  return true;
}

export function applyBlockType(
  editor: Editor,
  digit: number,
  range?: MaybeRange,
  at?: number,
  language?: string,
) {
  if (editor.isDestroyed || !editor.isEditable) return false;
  const tr = editor.state.tr;
  const explicit = range ? selectedBlocks(editor.state, range) : undefined;
  if (explicit === null) return false;
  if (!explicit && at !== undefined) {
    if (at < 0 || at >= tr.doc.content.size || !tr.doc.nodeAt(at)?.isBlock)
      return false;
    tr.setSelection(NodeSelection.create(tr.doc, at));
  }
  if (!turnBlock(tr, digit, explicit, language)) return false;
  if (tr.docChanged || tr.selectionSet)
    editor.view.dispatch(tr.scrollIntoView());
  if (!editor.isDestroyed) editor.view.focus();
  return true;
}
