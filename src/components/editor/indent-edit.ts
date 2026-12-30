import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import {
  TextSelection,
  NodeSelection,
  Selection,
  EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import type { MaybeRange } from "@/lib/block-selection";
import {
  selectedBlocks,
  visibleBlockSelection,
  type BlockRun,
} from "./block-commands";
import { finishListMarker, isList, listPart, moveListRows } from "./list-edit";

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
): Transaction | null {
  const run = selectedBlocks(state, range, at, true);
  if (run && isList(run.parent)) {
    const wrapper = state.doc.resolve(run.from);
    const container = wrapper.node(-1);
    // A first item has no sibling to sink under. Move its list under the
    // preceding block. Reversing that operation must keep the bullet.
    if (
      run.first === 0 &&
      ((!lift && !["listItem", "taskItem"].includes(container.type.name)) ||
        (lift && container.type.name === name && wrapper.index(-1) > 0))
    ) {
      return moveListPrefix(state, run, lift);
    }
    return moveListRows(state, run, lift);
  }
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
  if (isList(previous) && nodes.every(isList)) {
    const row = previous.lastChild!;
    const children = Fragment.fromArray(nodes);
    if (!row.canReplace(row.childCount, row.childCount, children)) return null;
    tr.delete(from, to).insert(from - 2, children);
    selectMoved(tr, state, from, to, -2);
    return tr.scrollIntoView();
  }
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

/** Keep later siblings in their original position when only a prefix moves. */
function moveListPrefix(
  state: EditorState,
  run: BlockRun,
  lift: boolean,
): Transaction | null {
  const { parent, last, nodes, from } = run;
  const start = from - 1;
  if (last === parent.childCount - 1)
    return indentBlocks(state, lift, null, start);
  const prefix = parent.copy(Fragment.fromArray(nodes));
  const rest = listPart(
    parent,
    last + 1,
    parent.content.content.slice(last + 1),
  );
  const tr = closeHistory(state.tr).replaceWith(
    start,
    start + parent.nodeSize,
    [prefix, rest],
  );
  selectMoved(tr, state, run.from, run.to, 0);
  const split = EditorState.create({ doc: tr.doc, selection: tr.selection });
  const move = indentBlocks(split, lift, null, start);
  return move && appendMove(tr, move);
}

function appendMove(tr: Transaction, move: Transaction) {
  for (const step of move.steps) tr.step(step);
  return tr
    .setSelection(move.selection.getBookmark().resolve(tr.doc))
    .scrollIntoView();
}

/** Null delegates to the surrounding editor. A handled but unchanged Tab
 * keeps focus in the first item when there is no possible parent. */
export function listTab(state: EditorState, lift: boolean): Transaction | null {
  const { $from } = state.selection;
  let inList = false;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (
      node.type.spec.code ||
      ["tableCell", "tableHeader"].includes(node.type.name)
    )
      return null;
    if (isList(node)) inList = true;
  }
  const marker = !lift && finishListMarker(state);
  if (marker) {
    if (marker.nested) return marker.tr.scrollIntoView();
    const after = EditorState.create({
      doc: marker.tr.doc,
      selection: marker.tr.selection,
    });
    const move = indentBlocks(after, false);
    return move ? appendMove(marker.tr, move) : marker.tr.scrollIntoView();
  }
  if (!inList) return null;
  const run = selectedBlocks(state, null, undefined, true);
  if (!run || !isList(run.parent)) return state.tr;
  return indentBlocks(state, lift) ?? state.tr;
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
