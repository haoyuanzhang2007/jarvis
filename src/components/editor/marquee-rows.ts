import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { EditorState, Selection, type Transaction } from "@tiptap/pm/state";
import type { Mappable } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { editBlocks, type BlockRun, type BlockAction } from "./block-commands";
import { acceptsBlockDrop, blockMove, type BlockTarget } from "./block-reorder";
import { separateEdit } from "./edit-history";
import { isList, listPart } from "./list-edit";
import { turnBlock } from "./turn-block";

export type Row = { from: number; to: number };
export function documentRows(doc: PMNode) {
  const rows: Row[] = [];
  doc.forEach((node, pos) => {
    if (isList(node))
      node.forEach((item, off) =>
        rows.push({ from: pos + 1 + off, to: pos + 1 + off + item.nodeSize }),
      );
    else rows.push({ from: pos, to: pos + node.nodeSize });
  });
  return rows;
}

// A list is one storage block but each of its visible items is an independent
// row. Keep exact boundaries until an edit commits. Selecting never splits it.
export class MarqueeRows extends Selection {
  override visible = false;
  static between(doc: PMNode, from: number, to: number) {
    return new MarqueeRows(doc.resolve(from), doc.resolve(to));
  }
  eq(other: Selection) {
    return (
      other instanceof MarqueeRows &&
      other.anchor === this.anchor &&
      other.head === this.head
    );
  }
  map(doc: PMNode, mapping: Mappable): Selection {
    if (doc === this.$from.doc) return this;
    const a = doc.resolve(mapping.map(this.from, 1)),
      b = doc.resolve(mapping.map(this.to, -1));
    if (
      a.pos >= b.pos ||
      a.parent.type !== this.$from.parent.type ||
      b.parent.type !== this.$to.parent.type ||
      a.depth !== this.$from.depth ||
      b.depth !== this.$to.depth ||
      !a.nodeAfter?.isBlock ||
      !b.nodeBefore?.isBlock
    )
      return Selection.near(a);
    return new MarqueeRows(a, b);
  }
  getBookmark() {
    return Selection.near(this.$from).getBookmark();
  }
  toJSON() {
    return Selection.near(this.$from).toJSON();
  }
  rows() {
    if (this.$from.depth && this.$from.sameParent(this.$to)) {
      const start = this.$from.index();
      return Array.from({ length: this.$to.index() - start }, (_, i) => ({
        from: this.$from.posAtIndex(start + i),
        to: this.$from.posAtIndex(start + i + 1),
      }));
    }
    return documentRows(this.$from.doc).filter(
      (r) => r.from >= this.from && r.to <= this.to,
    );
  }
  content() {
    const { $from: a, $to: b } = this;
    if (a.depth && a.sameParent(b))
      return new Slice(
        Fragment.from(
          listPart(
            a.parent,
            a.index(),
            a.parent.content.content.slice(a.index(), b.index()),
          ),
        ),
        0,
        0,
      );
    const cut = a.doc.cut(a.pos, b.pos);
    const nodes = cut.content.content.slice();
    if (a.depth)
      nodes[0] = listPart(a.parent, a.index(), nodes[0].content.content);
    return new Slice(Fragment.fromArray(nodes), 0, 0);
  }
}

// Split only at the open edges of a mixed selection. Keep the original ID
// on the prefix, continue ordered numbering, and commit all steps together.
function boundary(tr: Transaction, pos: number) {
  const p = tr.doc.resolve(pos);
  if (!p.depth) return pos;
  if (!p.index()) return p.before();
  if (p.index() === p.parent.childCount) return p.after();
  const { type, attrs } = p.parent;
  tr.split(pos, 1, [
    {
      type,
      attrs: {
        ...attrs,
        id: null,
        start: Number(attrs.start ?? 1) + p.index(),
      },
    },
  ]);
  return pos + 1;
}
function prepare(state: EditorState, s: MarqueeRows) {
  const tr = separateEdit(state.tr);
  const local = s.$from.sameParent(s.$to);
  const from = local ? s.from : boundary(tr, s.from);
  const to = local ? s.to : boundary(tr, tr.mapping.map(s.to));
  const a = tr.doc.resolve(from),
    b = tr.doc.resolve(to);
  const first = a.index(),
    last = b.index() - 1;
  const run: BlockRun = {
    parent: a.parent,
    first,
    last,
    from,
    to,
    nodes: a.parent.content.content.slice(first, last + 1),
  };
  return { tr, run };
}

function append(tr: Transaction, change: Transaction) {
  for (const step of change.steps) tr.step(step);
  return tr.setSelection(Selection.near(tr.doc.resolve(change.selection.from)));
}

export function moveMarquee(
  state: EditorState,
  s: MarqueeRows,
  target: BlockTarget,
  copy: boolean,
) {
  if (s.$from.doc !== state.doc || !acceptsBlockDrop(s, target, copy))
    return null;
  const { tr, run } = prepare(state, s);
  let at = tr.mapping.map(target.at);
  const dest = tr.doc.resolve(at);
  // Pasting paragraphs between list items must divide the destination, not
  // coerce paragraphs into list items or remove the remaining suffix.
  const divide =
    dest.depth === 1 &&
    isList(dest.parent) &&
    run.parent === tr.doc &&
    !target.side;
  const before = tr.steps.length;
  if (divide) at = boundary(tr, at);
  const source =
    tr.steps.length === before
      ? run
      : {
          from: tr.mapping.slice(before).map(run.from, 1),
          to: tr.mapping.slice(before).map(run.to, -1),
        };
  const list =
    !divide && target.list
      ? {
          ...target.list,
          pos: tr.mapping.map(target.list.pos),
        }
      : undefined;
  const temp = EditorState.create({ doc: tr.doc });
  const move = blockMove(temp, source, { ...target, at, list }, copy);
  return move
    ? append(tr, move)
        .setMeta("uiEvent", "drop")
        .setMeta("jarvis:drop-range", move.getMeta("jarvis:drop-range"))
    : null;
}

type Command = BlockAction | { digit: number } | { color: string | null };
export function changeRows(
  state: EditorState,
  s: MarqueeRows,
  command: Command,
) {
  if (s.$from.doc !== state.doc) return null;
  const { tr, run } = prepare(state, s);
  if (typeof command === "object") {
    if ("digit" in command)
      return turnBlock(tr, command.digit, run) ? tr : null;
    const shade = separateEdit(state.tr);
    for (const { from } of s.rows()) {
      const node = state.doc.nodeAt(from)!;
      const offset = isList(state.doc.resolve(from).parent) ? 1 : 0;
      const block = offset ? node.firstChild : node;
      if (block && "blockColor" in block.attrs)
        shade.setNodeAttribute(from + offset, "blockColor", command.color);
    }
    return shade.docChanged ? shade : null;
  }
  const change = editBlocks(EditorState.create({ doc: tr.doc }), run, command);
  if (!change) return null;
  append(tr, change.transaction);
  if (command !== "delete") {
    const start = change.destination;
    tr.setSelection(
      MarqueeRows.between(tr.doc, start, start + run.to - run.from),
    );
  }
  return tr;
}

export function editRows(view: EditorView, s: MarqueeRows, command: Command) {
  if (
    view.isDestroyed ||
    !view.editable ||
    view.composing ||
    view.state.selection !== s
  )
    return;
  const tr = changeRows(view.state, s, command);
  if (tr) view.dispatch(tr.scrollIntoView());
  view.focus();
}

export function marqueeKey(
  view: EditorView,
  e: KeyboardEvent,
  digit: number | null,
) {
  const s = view.state.selection;
  if (
    !(s instanceof MarqueeRows) ||
    view.composing ||
    e.isComposing ||
    e.keyCode === 229 ||
    !view.editable
  )
    return false;
  const mod = e.metaKey || e.ctrlKey;
  const vertical = e.key === "ArrowUp" || e.key === "ArrowDown";
  if (digit !== null) editRows(view, s, { digit });
  else if (mod && e.key.toLowerCase() === "d") editRows(view, s, "duplicate");
  else if (mod && e.shiftKey && vertical)
    editRows(view, s, e.key === "ArrowUp" ? "up" : "down");
  else if (e.key === "Backspace" || e.key === "Delete")
    editRows(view, s, "delete");
  else if (
    e.key === "Escape" ||
    e.key === "Enter" ||
    vertical ||
    e.key === "ArrowLeft" ||
    e.key === "ArrowRight"
  ) {
    const end = e.key === "ArrowRight" || e.key === "ArrowDown";
    view.dispatch(
      view.state.tr.setSelection(
        Selection.near(end ? s.$to : s.$from, end ? -1 : 1),
      ),
    );
  } else return false;
  e.preventDefault();
  return true;
}
