import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { Selection, type Transaction } from "@tiptap/pm/state";
import type { Mappable } from "@tiptap/pm/transform";
import type { BlockTarget } from "./block-reorder";
import { isList, listPart } from "./list-edit";
import type { Row } from "./marquee-rows";

// Picked rows are sorted, non-overlapping direct blocks or direct list items.
// A text/API range spanning the holes would silently include skipped siblings.
export function mapPicked(before: PMNode, doc: PMNode, mapping: Mappable, rows: Row[]) {
  const next: Row[] = [];
  for (const row of rows) {
    const from = mapping.map(row.from, 1), to = mapping.map(row.to, -1);
    const point = doc.resolve(from);
    const node = point.nodeAfter;
    const old = before.nodeAt(row.from);
    if (!node || !old || node.type !== old.type || node.attrs.id !== old.attrs.id ||
        from + node.nodeSize !== to || from < (next.at(-1)?.to ?? 0) ||
        point.depth !== before.resolve(row.from).depth || (point.depth && !isList(point.parent))) return null;
    next.push({ from, to });
  }
  return next;
}

// Work back-to-front when removing or converting sibling runs. Never let
// deleting an entire list create an empty filler item.
export function siblingRuns(rows: Row[]) {
  const runs: Row[] = [];
  for (const row of rows) {
    const last = runs.at(-1);
    if (last?.to === row.from) last.to = row.to;
    else runs.push({ ...row });
  }
  return runs;
}

export function erasePicked(tr: Transaction, rows: Row[]) {
  for (const { from, to } of siblingRuns(rows).reverse()) {
    const a = tr.doc.resolve(from), b = tr.doc.resolve(to);
    if (!a.sameParent(b) || a.posAtIndex(a.index()) !== from || b.posAtIndex(b.index()) !== to)
      return null;
    if (a.depth && !a.index() && b.index() === a.parent.childCount)
      tr.delete(a.before(), b.after());
    else tr.delete(from, to);
  }
  return tr.setSelection(Selection.near(tr.doc.resolve(Math.min(rows[0].from, tr.doc.content.size))));
}

export function pickedBlocks(doc: PMNode, rows: Row[]) {
  const result: PMNode[] = [];
  for (let i = 0; i < rows.length;) {
    const point = doc.resolve(rows[i++].from);
    const node = point.nodeAfter!;
    if (!point.depth) {
      result.push(node);
      continue;
    }
    // Keep the first displayed number, marker style, checked states, IDs
    // and descendants. A partial list leaves the wrapper ID at its source.
    const items = [node];
    while (i < rows.length && rows[i].from < point.end())
      items.push(doc.nodeAt(rows[i++].from)!);
    const part = listPart(point.parent, point.index(), items);
    result.push(items.length === point.parent.childCount ? point.parent :
      part.type.create({ ...part.attrs, id: null }, part.content, part.marks));
  }
  return Fragment.fromArray(result);
}

export function acceptsPickedDrop(doc: PMNode, rows: Row[], target: BlockTarget) {
  const { at, side } = target;
  if (!Number.isInteger(at) || at < 0 || at > doc.content.size ||
      (target.list && target.list.zone !== "align")) return false;
  // A gap between selections is a real destination. A column must not
  // wrap a block that contains any of the source items.
  if (side) {
    const other = doc.nodeAt(at);
    return !!other && !rows.some(row => row.from < at + other.nodeSize && row.to > at);
  }
  return !rows.some(row => at > row.from && at < row.to);
}
