import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import {
  TextSelection,
  NodeSelection,
  Selection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import type { MaybeRange } from "@/lib/block-selection";
import { selectedBlocks, visibleBlockSelection } from "./block-commands";

const name = "indentGroup";
function attach(parent: PMNode, children: readonly PMNode[]) {
  const group = parent.type.schema.nodes[name];
  if (!group || !children.length) return null;
  const previous =
    parent.type === group
      ? parent.content
      : Fragment.from(
          parent.type.create(
            { ...parent.attrs, id: null },
            parent.content,
            parent.marks,
          ),
        );
  const content = previous.append(Fragment.fromArray([...children]));
  if (!group.validContent(content)) return null;
  return group.create({ id: parent.attrs.id }, content);
}

export function collapseIndent(group: PMNode, rows: readonly PMNode[]) {
  const only = rows[0];
  return rows.length === 1
    ? only.type.create(
        { ...only.attrs, id: group.attrs.id ?? only.attrs.id },
        only.content,
        only.marks,
      )
    : group.copy(Fragment.fromArray([...rows]));
}

function selectMoved(
  tr: Transaction,
  state: EditorState,
  from: number,
  to: number,
  offset: number,
  tail?: { pos: number; amount: number },
) {
  const selection = visibleBlockSelection(state.selection);
  function moved(pos: number) {
    return pos + offset + (tail && pos >= tail.pos ? tail.amount : 0);
  }
  if (selection.from >= from && selection.to <= to) {
    if (selection instanceof TextSelection) {
      const a = moved(selection.anchor),
        b = moved(selection.head);
      if (
        tr.doc.resolve(a).parent.inlineContent &&
        tr.doc.resolve(b).parent.inlineContent
      ) {
        tr.setSelection(TextSelection.create(tr.doc, a, b));
        return;
      }
    } else if (
      selection instanceof NodeSelection &&
      tr.doc.nodeAt(from + offset)
    ) {
      tr.setSelection(NodeSelection.create(tr.doc, from + offset));
      return;
    }
  }
  tr.setSelection(Selection.near(tr.doc.resolve(from + offset), 1));
}

/** The first block is the parent. Keep the group as one selectable,
 * movable block and retain all child ids, marks, embeds and attributes. */
export function indentBlocks(
  state: EditorState,
  lift: boolean,
  range?: MaybeRange,
  at?: number,
) {
  const run = selectedBlocks(state, range, at, true);
  if (
    !run ||
    !["doc", name, "column", "callout", "blockquote", "toggle"].includes(
      run.parent.type.name,
    )
  )
    return null;
  const { first, last, nodes, from, to, parent } = run;
  const tr = closeHistory(state.tr);
  const start = state.doc.resolve(from);
  if (lift) {
    if (
      first < 1 ||
      ![name, "toggle", "callout", "blockquote"].includes(parent.type.name)
    )
      return null;
    const outer = start.node(-1),
      index = start.index(-1);
    const prefix = parent.content.content.slice(0, first);
    const left =
      parent.type.name === name
        ? collapseIndent(parent, prefix)
        : parent.copy(Fragment.fromArray(prefix));
    const siblings = parent.content.content.slice(last + 1);
    const lastRow = nodes[nodes.length - 1];
    const next = siblings.length ? attach(lastRow, siblings) : lastRow;
    if (!next) return null;
    const replacement = Fragment.fromArray([left, ...nodes.slice(0, -1), next]);
    if (!outer.canReplace(index, index + 1, replacement)) return null;
    const atParent = start.before();
    tr.replaceWith(atParent, start.after(), replacement);
    const shift =
      siblings.length && lastRow.type.name !== name
        ? { pos: to - lastRow.nodeSize, amount: 1 }
        : undefined;
    selectMoved(tr, state, from, to, atParent + left.nodeSize - from, shift);
    return tr.scrollIntoView();
  }
  if (
    first === 0 ||
    (first === 1 &&
      (parent.type.name === name ||
        (parent.type.name === "toggle" && parent.attrs.titleFirst)))
  )
    return null;
  const previous = parent.child(first - 1);
  if (previous.type.name === "toggle") {
    const content = previous.content.append(Fragment.fromArray(nodes));
    if (!previous.type.validContent(content)) return null;
    tr.replaceWith(
      from - previous.nodeSize,
      to,
      previous.type.create({ ...previous.attrs, open: true }, content),
    );
    selectMoved(tr, state, from, to, -1);
    return tr.scrollIntoView();
  }
  if (
    previous.type.name !== name &&
    (!previous.isTextblock || !previous.content.size || previous.type.spec.code)
  )
    return null;
  const group = attach(previous, nodes);
  if (!group || !parent.canReplaceWith(first - 1, last + 1, group.type))
    return null;
  tr.replaceWith(from - previous.nodeSize, to, group);
  selectMoved(tr, state, from, to, previous.type.name === name ? -1 : 1);
  return tr.scrollIntoView();
}

export function exitIndent(state: EditorState, key: string) {
  const { $from, empty } = state.selection;
  if (
    !empty ||
    $from.depth < 2 ||
    $from.node(-1).type.name !== name ||
    $from.index(-1) < 1
  )
    return null;
  if (
    (key === "Backspace" && $from.parentOffset === 0) ||
    (key === "Enter" && !$from.parent.content.size)
  )
    return indentBlocks(state, true);
  return null;
}
