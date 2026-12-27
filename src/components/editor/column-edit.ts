import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { Selection, type Transaction } from "@tiptap/pm/state";

const MIN_WIDTH = 64;

export function columnWeight(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 1;
}

/** A drag redistributes the measured width of the pair, even in a five-column row. */
export function resizePair(
  left: number,
  right: number,
  px: number,
  delta: number,
) {
  if (px <= MIN_WIDTH * 2 || !Number.isFinite(px) || !Number.isFinite(delta))
    return null;
  const total = left + right;
  const minimum = (MIN_WIDTH * total) / px;
  const value = Math.min(
    total - minimum,
    Math.max(minimum, left + (delta * total) / px),
  );
  const round = (x: number) => Math.round(x * 10000) / 10000;
  return [round(value), round(total - value)] as const;
}

function blank(column: PMNode) {
  return (
    column.childCount === 1 &&
    column.firstChild?.type.name === "paragraph" &&
    !column.firstChild.content.size
  );
}

/** Removing a populated column moves its blocks into the neighbour. No lossy delete. */
export function mergeLastColumn(tr: Transaction, pos: number): boolean {
  const row = tr.doc.nodeAt(pos);
  if (!row || row.type.name !== "columns" || row.childCount <= 2) return false;
  const a = row.child(row.childCount - 2);
  const b = row.child(row.childCount - 1);
  const end = pos + 1 + row.content.size;
  const combined = blank(b)
    ? a.content
    : blank(a)
      ? b.content
      : a.content.append(b.content);
  const content = Fragment.from(a.copy(combined));
  if (!row.canReplace(row.childCount - 2, row.childCount, content))
    return false;
  tr.replaceWith(end - b.nodeSize - a.nodeSize, end, content);
  return true;
}

/** Position the caret at the start of a column after insert, Tab or Shift+Tab.
 * On reaching an edge, leave the row, creating a paragraph only at the end. */
export function moveInColumns(
  tr: Transaction,
  step: -1 | 1 | "first",
): boolean {
  const { $from, empty } = tr.selection;
  if (!empty) return false;
  for (let d = $from.depth - 1; d > 0; d--) {
    if (
      $from.node(d).type.name !== "column" ||
      $from.node(d - 1).type.name !== "columns"
    )
      continue;
    const row = $from.node(d - 1);
    const target = step === "first" ? 0 : $from.index(d - 1) + step;
    if (target < 0 || target >= row.childCount) {
      const dir = target < 0 ? -1 : 1;
      const outside = dir < 0 ? $from.before(d - 1) : $from.after(d - 1);
      const next = Selection.findFrom(tr.doc.resolve(outside), dir, true);
      if (next) tr.setSelection(next);
      else if (dir > 0) {
        const p = tr.doc.type.schema.nodes.paragraph;
        const $end = tr.doc.resolve(outside);
        if (p && $end.parent.canReplaceWith($end.index(), $end.index(), p)) {
          tr.insert(outside, p.create());
          tr.setSelection(Selection.near(tr.doc.resolve(outside + 1)));
        }
      }
    } else {
      let pos = $from.start(d - 1) + 1;
      for (let i = 0; i < target; i++) pos += row.child(i).nodeSize;
      tr.setSelection(Selection.near(tr.doc.resolve(pos)));
    }
    tr.scrollIntoView();
    return true;
  }
  return false;
}
