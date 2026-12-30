import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { liftListItem, sinkListItem } from "@tiptap/pm/schema-list";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { matchMarkdownShortcut } from "@/lib/markdown";
import { visibleBlockSelection, type BlockRun } from "./block-commands";
import { ListSelection } from "./list-selection";

export function isList(node: PMNode) {
  return ["bulletList", "orderedList", "taskList"].includes(node.type.name);
}

/** A row alone has no marker. Keep its list type and its displayed number
 * when copying the row, without copying its siblings or its ancestors. */
export function listForRow(doc: PMNode, pos: number) {
  if (pos < 0 || pos >= doc.content.size) return null;
  const point = doc.resolve(pos);
  const row = point.nodeAfter;
  if (!row || !isList(point.parent)) return null;
  const { parent } = point;
  return parent.type.create(
    {
      ...parent.attrs,
      start: Number(parent.attrs.start ?? 1) + point.index(),
    },
    row,
  );
}

/** Splitting a list gives the original anchor to its first part only. */
export function listPart(list: PMNode, start: number, rows: readonly PMNode[]) {
  return list.type.create(
    {
      ...list.attrs,
      id: start === 0 ? list.attrs.id : null,
      start: Number(list.attrs.start ?? 1) + start,
    },
    rows,
    list.marks,
  );
}

/** Bullet and ordered items share a node type, but lifting one into the
 * other would silently change its marker. Tasks could lose the checkbox
 * entirely. Split around the lifted run and retain both list containers. */
function liftMixedRows(state: EditorState, run: BlockRun) {
  const { from, parent, first, last, nodes } = run;
  const point = state.doc.resolve(from);
  const row = point.node(-1),
    outer = point.node(-2);
  const rowIndex = point.index(-2),
    childIndex = point.index(-1);
  const before = row.content.content.slice(0, childIndex);
  if (first)
    before.push(listPart(parent, 0, parent.content.content.slice(0, first)));
  const left = outer.copy(
    Fragment.fromArray([
      ...outer.content.content.slice(0, rowIndex),
      row.copy(Fragment.fromArray(before)),
    ]),
  );
  const tail = row.content.content.slice(childIndex + 1);
  if (last + 1 < parent.childCount) {
    tail.unshift(
      listPart(parent, last + 1, parent.content.content.slice(last + 1)),
    );
  }
  const moved = nodes.slice();
  const end = moved.length - 1;
  moved[end] = moved[end].copy(
    moved[end].content.append(Fragment.fromArray(tail)),
  );
  const blocks = [left, listPart(parent, first, moved)];
  if (rowIndex + 1 < outer.childCount) {
    blocks.push(
      listPart(outer, rowIndex + 1, outer.content.content.slice(rowIndex + 1)),
    );
  }
  const index = point.index(-3);
  if (!point.node(-3).canReplace(index, index + 1, Fragment.fromArray(blocks)))
    return null;
  const start = point.before(-2);
  const tr = closeHistory(state.tr).replaceWith(start, point.after(-2), blocks);
  const delta = start + left.nodeSize + 1 - from;
  const { anchor, head } = state.selection;
  tr.setSelection(TextSelection.create(tr.doc, anchor + delta, head + delta));
  return tr.scrollIntoView();
}

/** Resolve a menu action against the clicked row, even when the caret is
 * elsewhere. ProseMirror carries the row, marks and children in a single step. */
export function moveListRows(state: EditorState, run: BlockRun, lift: boolean) {
  const selection = visibleBlockSelection(state.selection);
  const { from, to, nodes } = run;
  // Keep the end inside the last title. A boundary at offset zero would be
  // interpreted as touching only the preceding row after the move.
  const last = nodes[nodes.length - 1];
  const target = selection instanceof ListSelection
    ? TextSelection.create(state.doc, from + 2, to - last.nodeSize + last.firstChild!.nodeSize)
    : selection instanceof TextSelection &&
    selection.from >= from &&
    selection.to <= to
      ? selection
      : TextSelection.near(state.doc.resolve(from + 1));
  const source =
    target === state.selection
      ? state
      : EditorState.create({ doc: state.doc, selection: target });
  const point = state.doc.resolve(from);
  const nested = point.depth >= 3 && isList(point.node(-2));
  if (lift && nested && point.node(-2).type !== run.parent.type)
    return liftMixedRows(source, run);
  const move = lift ? liftListItem : sinkListItem;
  let result: Transaction | null = null;
  move(nodes[0].type)(source, (tr) => {
    if (lift && !nested && run.last + 1 < run.parent.childCount) {
      const rest = tr.mapping.map(to) - 1;
      const suffix = tr.doc.nodeAt(rest);
      if (suffix?.type === run.parent.type) {
        tr.setNodeMarkup(rest, undefined, {
          ...suffix.attrs,
          id: run.first ? null : run.parent.attrs.id,
          start: Number(run.parent.attrs.start ?? 1) + run.last + 1,
        });
      }
    }
    result = closeHistory(tr);
  });
  return result as Transaction | null;
}

/** Tab can finish a marker just like Space. Only consume a bare, unformatted
 * marker at the end of a paragraph, never a dash in prose or an inline atom. */
export function finishListMarker(state: EditorState) {
  const { selection, schema } = state;
  const { $from, empty } = selection;
  const line = $from.parent;
  if (
    !empty ||
    line.type.name !== "paragraph" ||
    line.content.size > 16 ||
    line.childCount !== 1 ||
    !line.firstChild?.isText ||
    line.firstChild.marks.length ||
    $from.parentOffset !== line.content.size
  )
    return null;
  const marker = matchMarkdownShortcut(line.textContent.trimEnd() + " ");
  if (!marker || !["bullet", "ordered", "task"].includes(marker.kind))
    return null;
  const task = marker.kind === "task";
  const list =
    schema.nodes[
      task
        ? "taskList"
        : marker.kind === "ordered"
          ? "orderedList"
          : "bulletList"
    ];
  const item = schema.nodes[task ? "taskItem" : "listItem"];
  if (!list || !item) return null;
  const tr = closeHistory(state.tr);
  if (
    $from.node(-1).type === item &&
    $from.index(-1) === 0 &&
    $from.node(-2).type === list
  ) {
    // Enter already continued the list. Do not leave a literal second dash.
    tr.delete($from.start(), $from.end());
    if (task && marker.checked)
      tr.setNodeMarkup($from.before(-1), undefined, {
        ...$from.node(-1).attrs,
        checked: true,
      });
    return { tr, nested: false };
  }
  const paragraph = line.type.create(
    { ...line.attrs, id: null },
    Fragment.empty,
  );
  const row = item.create({ checked: marker.checked }, paragraph);
  const wrapper = list.create({ id: line.attrs.id, start: marker.start }, row);
  // Enter continued the previous type, but the marker asks for a different
  // child type (e.g. "[]" below a bullet). Replace only this fresh row.
  if (
    $from.depth >= 3 &&
    isList($from.node(-2)) &&
    $from.index(-2) > 0 &&
    $from.node(-1).childCount === 1 &&
    !$from.node(-1).attrs.checked
  ) {
    const previous = $from.node(-2).child($from.index(-2) - 1);
    if (
      !previous.canReplaceWith(previous.childCount, previous.childCount, list)
    )
      return null;
    const insertAt = $from.before(-1) - 1;
    tr.delete($from.before(-1), $from.after(-1)).insert(insertAt, wrapper);
    tr.setSelection(TextSelection.create(tr.doc, insertAt + 3));
    return { tr, nested: true };
  }
  const start = $from.before();
  const index = $from.index(-1);
  if (!$from.node(-1).canReplaceWith(index, index + 1, list)) return null;
  tr.replaceWith(start, $from.after(), wrapper);
  tr.setSelection(TextSelection.create(tr.doc, start + 3));
  return { tr, nested: false };
}
