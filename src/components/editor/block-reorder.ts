import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { Selection, EditorState, type Transaction } from "@tiptap/pm/state";
import { sinkListItem } from "@tiptap/pm/schema-list";
import { analyzeBlockDrop, type DropZone } from "@/lib/drag-indent";
import { copyBlock } from "./block-commands";
import { listPart } from "./list-edit";

export function insertionIndex(
  count: number,
  y: number,
  rect: (i: number) => Pick<DOMRect, "top" | "bottom">,
) {
  let lo = 0,
    hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const box = rect(mid);
    if (y < (box.top + box.bottom) / 2) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export type BlockSource = { from: number; to: number };
export type BlockTarget = {
  at: number;
  side?: "left" | "right";
  list?: { pos: number; zone: DropZone };
};

const items = new Set(["listItem", "taskItem"]);

export function blockSource(
  doc: PMNode,
  pos: number,
  ids: string[],
): BlockSource | null {
  if (pos < 0 || pos >= doc.content.size) return null;
  let start = doc.resolve(pos);
  if (start.depth && ids.length > 1 && ids.includes(start.node(1).attrs.id))
    start = doc.resolve(start.before(1));
  // A paragraph in the label of a bullet travels with the item and its sublist.
  if (start.index() === 0 && items.has(start.parent.type.name))
    start = doc.resolve(start.before());
  const row = start.nodeAfter;
  if (start.textOffset || !row?.isBlock) return null;
  if (!start.depth && ids.length > 1 && ids.includes(row.attrs.id)) {
    const first = start.parent.content.content.findIndex(
      (n) => n.attrs.id === ids[0],
    );
    if (
      first < 0 ||
      !ids.every((id, i) => doc.maybeChild(first + i)?.attrs.id === id)
    )
      return null;
    return {
      from: start.posAtIndex(first),
      to: start.posAtIndex(first + ids.length),
    };
  }
  return { from: start.pos, to: start.pos + row.nodeSize };
}

// A copy may be placed immediately before or after the original. A move to
// either gap is a no-op. Never offer a drop into the source's own descendants.
export function acceptsBlockDrop(
  source: BlockSource,
  target: BlockTarget,
  copy: boolean,
) {
  const { from, to } = source;
  if (target.list && target.list.zone !== "align")
    return target.list.pos < from || target.list.pos >= to;
  if (target.side) return target.at < from || target.at >= to;
  return (
    target.at < from ||
    target.at > to ||
    (copy && (target.at === from || target.at === to))
  );
}

// Build a single history event. Never dispatch a deletion unless the entire
// fragment fits. Copies get their own anchors even when inserted first.
export function blockMove(
  state: EditorState,
  source: BlockSource,
  target: BlockTarget,
  copy: boolean | Fragment = false,
) {
  const { doc, tr } = state;
  let { from, to } = source;
  const { at } = target;
  if (
    ![from, to, at, target.list?.pos ?? 0].every(
      (p) => Number.isInteger(p) && p >= 0 && p <= doc.content.size,
    ) ||
    !acceptsBlockDrop(source, target, !!copy)
  )
    return null;
  const start = doc.resolve(from),
    end = doc.resolve(to);
  if (
    (!start.sameParent(end) && !(copy instanceof Fragment)) ||
    from >= to ||
    start.textOffset ||
    end.textOffset ||
    !start.nodeAfter?.isBlock
  )
    return null;
  const original = copy instanceof Fragment ? new Slice(copy, 0, 0) : doc.slice(from, to);
  if (!original.content.size) return null;
  const slice = copy
    ? new Slice(
        Fragment.fromArray(original.content.content.map(copyBlock)),
        0,
        0,
      )
    : original;
  let content = slice.content;
  const contentInSource = content.childCount;
  const item = items.has(content.firstChild!.type.name);
  if (target.list && target.list.zone !== "align" && content.childCount === 1) {
    const plan = analyzeBlockDrop(state, {
      sourcePos: from,
      dropPos: target.list.pos,
      zone: target.list.zone,
      slice,
      // The indent planner only handles an internal source. Apply its
      // insertion/nesting steps for both modes, its deletion only for moves.
      moved: true,
    });
    if (plan && plan.node.type.validContent(plan.node.content)) {
      if (plan.insertPos > plan.source.from && plan.insertPos <= plan.source.to)
        return null;
      if (!copy) tr.delete(plan.source.from, plan.source.to);
      const pos = tr.mapping.map(plan.insertPos);
      tr.insert(pos, plan.node).setSelection(
        Selection.near(tr.doc.resolve(pos)),
      );
      const inserted = tr.steps.length;
      if (plan.nest) {
        const temp = EditorState.create({
          doc: tr.doc,
          selection: tr.selection,
        });
        if (
          !sinkListItem(plan.node.type)(temp, (nested) => {
            for (const step of nested.steps) tr.step(step);
          })
        )
          return null;
      }
      const begin = tr.mapping.slice(inserted).map(pos, 1);
      if (tr.doc.nodeAt(begin)?.eq(plan.node))
        tr.setMeta("jarvis:drop-range", {
          from: begin,
          to: begin + plan.node.nodeSize,
        });
      return tr.setMeta("uiEvent", "drop");
    }
  }
  const dest = doc.resolve(at);
  const index = dest.index();
  if (
    item &&
    dest.parent.type !== start.parent.type &&
    !dest.parent.canReplace(index, index, content)
  ) {
    const part = listPart(start.parent, start.index(), content.content);
    content = Fragment.from(copy || contentInSource !== start.parent.childCount ? copyBlock(part) : part);
  }
  if (item && start.parent.childCount === contentInSource && !copy) {
    from = start.before();
    to = start.after();
  }
  const placed = placeDrop(tr, content, target, { from, to }, !!copy);
  if (!placed) return null;
  const { from: begin, to: finish } = placed;
  if (copy) {
    return tr
      .setSelection(Selection.near(tr.doc.resolve(begin)))
      .setMeta("uiEvent", "drop")
      .setMeta("jarvis:drop-range", placed);
  }
  const left = tr.mapping.map(from, 1),
    right = tr.mapping.map(to, -1);
  if (left >= right) return null;
  const $left = tr.doc.resolve(left);
  if (
    $left.parent.type.name === "column" &&
    $left.parent.childCount === 1 &&
    $left.depth >= 2
  ) {
    const row = $left.node(-1);
    if (row.childCount === 2) {
      const sibling = row.child(1 - $left.index(-1));
      tr.replaceWith($left.before(-1), $left.after(-1), sibling.content);
    } else if (row.childCount > 2) tr.delete($left.before(), $left.after());
    else tr.delete(left, right);
  } else tr.delete(left, right);
  const next = tr.mapping.slice(1).map(begin);
  tr.setSelection(Selection.near(tr.doc.resolve(next))).setMeta(
    "jarvis:drop-range",
    { from: next, to: next + (finish - begin) },
  );
  return tr.setMeta("uiEvent", "drop");
}

// A disjoint selection is already detached in an uncommitted transaction.
// Both paths must use the same placeholder, column and schema checks.
export function placeDrop(
  tr: Transaction, content: Fragment, target: BlockTarget, source?: BlockSource, copy = false,
) {
  let { at } = target;
  let replace = 0, offset = 0;
  const dest = tr.doc.resolve(at);
  const index = dest.index(), schema = tr.doc.type.schema;
  const insertedSize = content.size;
  if (target.side) {
    const other = dest.nodeAfter;
    if (
      !other ||
      dest.depth ||
      other.type.name === "columns" ||
      !schema.nodes.column ||
      !schema.nodes.columns
    )
      return null;
    replace = other.nodeSize;
    const a = schema.nodes.column,
      b = schema.nodes.columns;
    if (!a.validContent(content) || !a.validContent(Fragment.from(other)))
      return null;
    const cols = [a.create(null, content), a.create(null, other)];
    if (target.side === "right") cols.reverse();
    offset = 2 + (target.side === "right" ? cols[0].nodeSize : 0);
    content = Fragment.from(b.create(null, cols));
  } else if (
    dest.depth &&
    dest.parent.childCount === 1 &&
    !dest.parent.attrs.titleFirst &&
    ["column", "tabPanel", "toggle"].includes(dest.parent.type.name) &&
    dest.parent.firstChild?.type.name === "paragraph" &&
    !dest.parent.firstChild.content.size
  ) {
    at = dest.start();
    replace = dest.parent.content.size;
  }
  if (source && (replace ? at < source.to && at + replace > source.from :
      !copy && at >= source.from && at <= source.to))
    return null;
  const i = replace && !target.side ? 0 : index;
  if (!dest.parent.canReplace(i, i + Number(!!replace), content)) return null;
  // Insert first, so removing the last block of a column can unwrap its
  // neighbour without losing a drop made into that neighbour.
  tr.replaceWith(at, at + replace, content);
  return { from: at + offset, to: at + offset + insertedSize };
}
