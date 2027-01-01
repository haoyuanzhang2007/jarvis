import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { MaybeRange } from "@/lib/block-selection";
import { isList } from "./list-edit";
import { selectedItem } from "./list-selection";
import { MarqueeRows, type Row } from "./marquee-rows";
import { WholeBlockSelection } from "./whole-block-selection";

type Paint = (range: MaybeRange) => void;

// The outer row owns its descendants. Only direct list items are separate
// rows here, matching the marquee. Never split a table, image or embed.
export function rowAt(point: ResolvedPos, side: -1 | 1): Row | null {
  const { doc } = point;
  const index = point.index(0) - Number(point.depth === 0 && side < 0);
  const block = doc.maybeChild(index);
  if (!block) return null;
  const start = point.posAtIndex(index, 0);
  if (!isList(block)) return { from: start, to: start + block.nodeSize };
  const list = point.depth ? point : doc.resolve(start + 1);
  const i = !point.depth
    ? side < 0
      ? block.childCount - 1
      : 0
    : point.index(1) - Number(point.depth === 1 && side < 0);
  const item = block.maybeChild(i);
  if (!item) return null;
  const from = list.posAtIndex(i, 1);
  return { from, to: from + item.nodeSize };
}

export function adjacentRow(doc: PMNode, row: Row, step: -1 | 1) {
  const edge = doc.resolve(step === 1 ? row.to : row.from);
  const next = rowAt(edge, step);
  if (next || !edge.depth) return next;
  return rowAt(doc.resolve(step === 1 ? edge.after(1) : edge.before(1)), step);
}

export function rowEnds(selection: Selection) {
  const reverse = selection.anchor > selection.head;
  const anchor = rowAt(selection.$anchor, reverse ? -1 : 1);
  const head = rowAt(selection.$head, reverse ? 1 : -1);
  return anchor && head ? { anchor, head } : null;
}

export function paintRows(view: EditorView, paint: Paint, anchor: Row, head: Row) {
  const { doc, tr } = view.state;
  const a = doc.resolve(anchor.from),
    h = doc.resolve(head.from);
  const anchorId = a.nodeAfter?.attrs.id,
    headId = h.nodeAfter?.attrs.id;
  if (!a.depth && !h.depth && anchorId && headId) {
    paint({ anchorId, headId });
  } else {
    const selection =
      anchor.from > head.from
        ? MarqueeRows.between(doc, anchor.to, head.from)
        : MarqueeRows.between(doc, anchor.from, head.to);
    view.dispatch(tr.setSelection(selection).setMeta("addToHistory", false));
  }
}

// An imported card, image or table stays one unit even if it renders
// lists of its own. Inside a real list, pick the deepest item under the
// pointer without silently selecting its parent and siblings.
function clickedRow(point: ResolvedPos, side: -1 | 1) {
  const top = rowAt(point, side);
  if (!top || point.depth < 3 || !isList(point.node(1))) return top;
  let picked = top;
  for (let d = 2; d <= point.depth; d++) {
    const name = point.node(d).type.name;
    if (name !== "listItem" && name !== "taskItem" && !isList(point.node(d))) break;
    if (!isList(point.node(d))) continue;
    const i = point.index(d) - Number(d === point.depth && side < 0);
    if (point.node(d).maybeChild(i))
      picked = { from: point.posAtIndex(i, d), to: point.posAtIndex(i + 1, d) };
  }
  return picked;
}

// Node views can own their mouse events (e.g. an imported chat, a link or
// a checkbox). Catch the modifier gesture before native text selection or
// the control acts, and suppress only its matching activation.
export function bindRowPicks(view: EditorView, paint: Paint, materialize: () => boolean) {
  const events = new AbortController();
  const capture = { signal: events.signal, capture: true };
  let handled = false;
  view.dom.addEventListener("mousedown", event => {
    handled = false;
    if (event.button !== 0 || !(event.metaKey || event.ctrlKey) || !view.editable || view.composing ||
        !(event.target instanceof Element) || event.target === view.dom ||
        event.target.closest("textarea, input:not([type=checkbox]), select, [role=textbox]:not(.ProseMirror)")) return;
    const { selection } = view.state;
    if (!event.shiftKey && (event.target.closest("a[href]") ||
        !(selection instanceof WholeBlockSelection || selection instanceof MarqueeRows || selectedItem(selection)))) return;
    if (materialize()) {
      const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (!found || !toggleRow(view, paint, found.inside >= 0 ? found.inside : found.pos)) return;
    }
    handled = true;
    event.preventDefault();
    event.stopPropagation();
  }, capture);
  view.dom.addEventListener("click", event => {
    if (!handled || !event.detail) return;
    handled = false;
    event.preventDefault();
    event.stopPropagation();
  }, capture);
  return () => events.abort();
}

// Meta+Shift toggles one visible row. When a hole is closed, return to
// an ordinary directed range, so Shift+Arrow and dragging keep working.
export function toggleRow(view: EditorView, paint: Paint, hit: number) {
  const { doc, selection } = view.state;
  const row = clickedRow(doc.resolve(hit), 1);
  if (!row) return false;
  if (!view.hasFocus()) view.focus();
  if (doc !== view.state.doc) return true;
  const range = selection instanceof MarqueeRows ? selection
    : selection instanceof WholeBlockSelection || selectedItem(selection)
      ? new MarqueeRows(selection.$anchor, selection.$head) : null;
  // A selection scoped to a nested editor cannot be combined with its
  // ancestor. Never widen it to a whole list, column, or toggle.
  const point = doc.resolve(row.from);
  const local = point.depth > 1 || (range && [range.$from, range.$to].some(p =>
    p.depth > 1 || (p.depth && !isList(p.parent))));
  const previous = range && (!local || (range.$from.sameParent(point) && range.$to.sameParent(point)))
    ? range.rows() : [];
  const remove = previous.some(r => r.from === row.from);
  const rows = remove ? previous.filter(r => r.from !== row.from)
    : [...previous, row].sort((a, b) => a.from - b.from);
  if (!rows.length) {
    const caret = Selection.findFrom(doc.resolve(row.from), 1, true) ??
      Selection.findFrom(doc.resolve(row.to), -1, true) ?? Selection.near(doc.resolve(row.to));
    view.dispatch(view.state.tr.setSelection(caret).setMeta("addToHistory", false));
  } else if (rows.every((r, i) => !i || rows[i - 1].to === r.from ||
      (!local && adjacentRow(doc, rows[i - 1], 1)?.from === r.from))) {
    const reverse = remove ? selection.anchor > selection.head : row.from === rows[0].from;
    paintRows(view, paint, reverse ? rows.at(-1)! : rows[0], reverse ? rows[0] : rows.at(-1)!);
  } else {
    const lead = rows.findIndex(r => r.from >= row.from);
    const next = MarqueeRows.pick(doc, rows, lead < 0 ? rows.length - 1 : lead);
    view.dispatch(view.state.tr.setSelection(next).setMeta("addToHistory", false));
  }
  return true;
}

// Native Shift+click still selects characters within the same editable row.
export function extendToRow(view: EditorView, paint: Paint, hit: number) {
  const { doc, selection } = view.state;
  const blocks =
    selection instanceof WholeBlockSelection || selection instanceof MarqueeRows || selectedItem(selection);
  const side = blocks && selection.anchor > selection.head ? -1 : 1;
  const anchor = clickedRow(selection.$anchor, side);
  const head = clickedRow(doc.resolve(hit), 1);
  if (anchor && head) {
    const a = doc.resolve(anchor.from), b = doc.resolve(head.from);
    if ((a.depth > 1 || b.depth > 1) && !a.sameParent(b)) return blocks;
  }
  if (!anchor || !head || (!blocks && anchor.from === head.from)) return false;
  if (!view.hasFocus()) view.focus();
  if (doc !== view.state.doc) return true;
  paintRows(view, paint, anchor, head);
  return true;
}

export function stepRows(view: EditorView, paint: Paint, step: -1 | 1, extend: boolean) {
  const { doc, selection } = view.state;
  // Keep the nested-list and cell navigation of the local editor.
  if (
    !(
      selection instanceof WholeBlockSelection ||
      selection instanceof MarqueeRows ||
      (extend && selectedItem(selection))
    )
  )
    return false;
  if (selection.$from.depth > 1 || (selection.$from.depth && !isList(selection.$from.parent))) {
    if (!(selection instanceof MarqueeRows) || !selection.$from.sameParent(selection.$to)) return false;
    const { $from, $to } = selection;
    const reverse = selection.anchor > selection.head;
    const first = $from.index(),
      last = $to.index() - 1;
    const next = (reverse ? first : last) + step;
    const title = $from.parent.type.name === "indentGroup" || $from.parent.attrs.titleFirst;
    if (next < (title ? 1 : 0) || next >= $from.parent.childCount) return true;
    const anchor = extend ? (reverse ? last : first) : next;
    const a = $from.posAtIndex(anchor + Number(anchor > next)),
      b = $from.posAtIndex(next + Number(anchor <= next));
    view.dispatch(view.state.tr.setSelection(MarqueeRows.between(doc, a, b)).scrollIntoView());
    return true;
  }
  // Preserve ListSelection (and NodeSelection when contracting to one item)
  // inside a list. Only hand off to the cross-block range at its boundary.
  if (selectedItem(selection)) {
    const { $from, $to } = selection;
    const edge = selection.anchor > selection.head ? $from.index() : $to.index() - 1;
    if (edge + step >= 0 && edge + step < $from.parent.childCount) return false;
  }
  const ends = rowEnds(selection);
  if (!ends) return false;
  let next = adjacentRow(doc, ends.head, step);
  while (next) {
    const el = view.nodeDOM(next.from);
    if (!(el instanceof HTMLElement) || el.getClientRects().length) {
      paintRows(view, paint, extend ? ends.anchor : next, next);
      if (el instanceof HTMLElement && el.isConnected) el.scrollIntoView({ block: "nearest" });
      break;
    }
    next = adjacentRow(doc, next, step);
  }
  return true;
}
