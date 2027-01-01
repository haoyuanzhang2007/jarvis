import { Fragment, Slice, type Node as PMNode, type ResolvedPos } from "@tiptap/pm/model";
import { EditorState, Selection, SelectionRange, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { Mappable } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { copyBlock, editBlocks, type BlockRun, type BlockAction } from "./block-commands";
import { acceptsBlockDrop, blockMove, placeDrop, type BlockTarget } from "./block-reorder";
import { acceptsPickedDrop, erasePicked, mapPicked, pickedBlocks, siblingRuns } from "./picked-rows";
import { separateEdit } from "./edit-history";
import { isList, listPart } from "./list-edit";
import { turnBlock } from "./turn-block";
import { moveRowGroup } from "./move-row";
import { indentBlocks } from "./indent-edit";
import { ListSelection } from "./list-selection";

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

  // Keep the main range on the focused row. Native mark commands use
  // all ranges. No plugin sees an inclusive span across unselected rows.
  constructor(a: ResolvedPos, b: ResolvedPos, readonly picked?: Row[]) {
    super(a, b, picked && [new SelectionRange(a, b),
      ...picked.filter(row => row.from !== a.pos)
        .map(row => new SelectionRange(a.doc.resolve(row.from), a.doc.resolve(row.to)))]);
  }
  static pick(doc: PMNode, rows: Row[], lead: number) {
    const focus = rows[lead];
    return new MarqueeRows(doc.resolve(focus.from), doc.resolve(focus.to), rows);
  }
  includes(pos: number) {
    return this.picked ? this.picked.some(r => pos >= r.from && pos < r.to)
      : pos >= this.from && pos < this.to;
  }
  get edges(): MarqueeRows {
    return this.picked ? MarqueeRows.between(this.$from.doc, this.picked[0].from, this.picked.at(-1)!.to) : this;
  }

  static between(doc: PMNode, from: number, to: number) {
    return new MarqueeRows(doc.resolve(from), doc.resolve(to));
  }
  eq(other: Selection) {
    return (
      other instanceof MarqueeRows &&
      other.anchor === this.anchor &&
      other.head === this.head &&
      this.picked?.length === other.picked?.length &&
      (!this.picked || this.picked.every((r, i) => r.from === other.picked![i].from && r.to === other.picked![i].to))
    );
  }
  map(doc: PMNode, mapping: Mappable): Selection {
    if (doc === this.$from.doc) return this;
    if (this.picked) {
      const next = mapPicked(this.$from.doc, doc, mapping, this.picked);
      return next ? MarqueeRows.pick(doc, next, this.picked.findIndex(r => r.from === this.from))
        : Selection.near(doc.resolve(mapping.map(this.from, 1)));
    }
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
    return this.anchor > this.head ? new MarqueeRows(b, a) : new MarqueeRows(a, b);
  }
  getBookmark() {
    return Selection.near(this.$from).getBookmark();
  }
  toJSON() {
    return Selection.near(this.$from).toJSON();
  }
  rows() {
    if (this.picked) return this.picked;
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
    if (this.picked) return new Slice(pickedBlocks(this.$from.doc, this.picked), 0, 0);
    const { $from: a, $to: b } = this;
    if (a.depth && a.sameParent(b) && !isList(a.parent))
      return new Slice(a.parent.content.cut(a.parentOffset, b.parentOffset), 0, 0);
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

/** Replace exactly the selected siblings. A closed list range keeps its
 * marker. A mixed range gets a paragraph between the two untouched edges. */
export function typeOverRows(state: EditorState, s: MarqueeRows, text: string) {
  if (!text || s.picked || state.doc !== s.$from.doc) return null;
  const { tr, run } = prepare(state, s);
  const list = isList(run.parent);
  const line = state.schema.nodes.paragraph.create(null, state.schema.text(text));
  const replacement = list ? run.nodes[0].type.create(null, line) : line;
  if (!run.parent.canReplaceWith(run.first, run.last + 1, replacement.type)) return null;
  tr.replaceWith(run.from, run.to, replacement);
  const caret = run.from + (list ? 2 : 1) + text.length;
  return tr.setSelection(TextSelection.create(tr.doc, caret)).setStoredMarks([]).scrollIntoView();
}

function append(tr: Transaction, change: Transaction) {
  for (const step of change.steps) tr.step(step);
  return tr.setSelection(Selection.near(tr.doc.resolve(change.selection.from)));
}

// Detach exact picks before resolving a gap, even a gap between two
// selected runs. Failure at any step discards the uncommitted transaction.
function movePicked(state: EditorState, rows: Row[], target: BlockTarget, copy: boolean) {
  if (!acceptsPickedDrop(state.doc, rows, target)) return null;
  let content = pickedBlocks(state.doc, rows);
  const tr = separateEdit(state.tr);
  if (copy) content = Fragment.fromArray(content.content.map(copyBlock));
  else if (!erasePicked(tr, rows)) return null;
  let at = tr.mapping.map(target.at);
  const point = tr.doc.resolve(at);
  if (isList(point.parent) && !target.side) {
    if (content.childCount === 1 && content.firstChild!.type === point.parent.type)
      content = content.firstChild!.content;
    else if (point.depth === 1) at = boundary(tr, at);
    else return null;
  }
  const span = placeDrop(tr, content, { ...target, at });
  if (!span) return null;
  return tr.setSelection(MarqueeRows.between(tr.doc, span.from, span.to))
    .setMeta("uiEvent", "drop").setMeta("jarvis:drop-range", span);
}

export function moveMarquee(
  state: EditorState,
  s: MarqueeRows,
  target: BlockTarget,
  copy: boolean,
) {
  if (s.$from.doc !== state.doc) return null;
  if (s.picked) return movePicked(state, s.picked, target, copy);
  if (!acceptsBlockDrop(s, target, copy))
    return null;
  // For a copy, only the destination may split. Preparing the original
  // mixed range would leave unrelated list fragments at the source.
  const copied = copy && !s.$from.sameParent(s.$to) ? s.content().content : null;
  const { tr, run } = copied
    ? { tr: separateEdit(state.tr), run: { from: s.from, to: s.to, parent: state.doc } }
    : prepare(state, s);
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
  const move = blockMove(temp, source, { ...target, at, list }, copied ?? copy);
  return move
    ? append(tr, move)
        .setMeta("uiEvent", "drop")
        .setMeta("jarvis:drop-range", move.getMeta("jarvis:drop-range"))
    : null;
}

// Keep list prefixes and suffixes outside the operation. In particular, a
// paragraph plus two items must not indent the rest of the list with them.
export function indentRows(state: EditorState, s: MarqueeRows, lift: boolean) {
  if (s.picked || state.doc !== s.$from.doc) return null;
  const { tr, run } = prepare(state, s);
  const point = tr.doc.resolve(run.from);
  const reverse = s.anchor > s.head;
  const group = isList(run.parent)
    ? ListSelection.rows(point, run.first, run.last)
    : MarqueeRows.between(tr.doc, run.from, run.to);
  const move = indentBlocks(EditorState.create({ doc: tr.doc, selection: group }), lift);
  if (!move?.docChanged) return null;
  append(tr, move);
  // Reuse the exact moved siblings so that Shift+Tab can reverse this action
  // and commands issued right after Tab cannot affect the parent block.
  const { doc } = tr;
  let start: number | undefined;
  doc.descendants((node, pos, parent, index) => {
    if (start !== undefined) return false;
    if (node !== run.nodes[0] || !parent) return true;
    if (run.nodes.every((child, i) => parent.maybeChild(index + i) === child)) start = pos;
    return false;
  });
  if (start !== undefined) {
    const end = start + run.to - run.from;
    tr.setSelection(MarqueeRows.between(doc, reverse ? end : start, reverse ? start : end));
  }
  return tr.scrollIntoView();
}

type Command = BlockAction | { digit: number } | { color: string | null } | { lift: boolean };
export function changeRows(
  state: EditorState,
  s: MarqueeRows,
  command: Command,
) {
  if (s.$from.doc !== state.doc) return null;
  const directed = (doc: PMNode, from: number, to: number) =>
    s.anchor > s.head ? MarqueeRows.between(doc, to, from) : MarqueeRows.between(doc, from, to);
  if (typeof command === "object" && "lift" in command) return indentRows(state, s, command.lift);
  if ((command === "up" || command === "down") &&
      (s.picked || [s.$from, s.$to].every(p => !p.depth || (p.depth === 1 && isList(p.parent))))) {
    const result = moveRowGroup(state, s.edges, command === "up",
      s.picked && new Set(s.picked.map(r => r.from)));
    if (result?.moved && s.picked) {
      const lead = s.picked.findIndex(r => r.from === s.from);
      return result.tr.setSelection(MarqueeRows.pick(result.tr.doc, result.moved, lead));
    }
    return result ? result.tr.setSelection(directed(result.tr.doc, result.from, result.to)) : null;
  }
  if (typeof command === "object" && "color" in command) {
    const shade = separateEdit(state.tr);
    for (const { from } of s.rows()) {
      const node = state.doc.nodeAt(from)!;
      if ("blockColor" in node.attrs && node.attrs.blockColor !== command.color)
        shade.setNodeAttribute(from, "blockColor", command.color);
    }
    return shade.docChanged ? shade : null;
  }
  if (s.picked) {
    if (command === "duplicate")
      return movePicked(state, s.picked, { at: s.picked.at(-1)!.to }, true);
    const tr = separateEdit(state.tr);
    if (command === "delete") return erasePicked(tr, s.picked);
    if (typeof command !== "object") return null;
    for (const { from, to } of siblingRuns(s.picked).reverse()) {
      const a = tr.doc.resolve(from), b = tr.doc.resolve(to);
      if (!a.sameParent(b)) return null;
      if (!turnBlock(tr, command.digit, {
        parent: a.parent, first: a.index(), last: b.index() - 1, from, to,
        nodes: a.parent.content.content.slice(a.index(), b.index()),
      })) return null;
    }
    return tr.docChanged ? tr : null;
  }
  const { tr, run } = prepare(state, s);
  if (typeof command === "object") return turnBlock(tr, command.digit, run) ? tr : null;
  const change = editBlocks(EditorState.create({ doc: tr.doc }), run, command);
  if (!change) return null;
  append(tr, change.transaction);
  if (command !== "delete") {
    const start = change.destination;
    tr.setSelection(
      directed(tr.doc, start, start + run.to - run.from),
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
    e.defaultPrevented ||
    view.composing ||
    e.isComposing ||
    e.keyCode === 229 ||
    !view.editable
  )
    return false;
  const mod = e.metaKey || e.ctrlKey;
  const vertical = e.key === "ArrowUp" || e.key === "ArrowDown";
  if (digit !== null) editRows(view, s, { digit });
  else if (e.key === "Tab" && !mod && !e.altKey) editRows(view, s, { lift: e.shiftKey });
  else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") editRows(view, s, "duplicate");
  else if (vertical && (mod && e.shiftKey && !e.altKey || !mod && !e.shiftKey && e.altKey))
    editRows(view, s, e.key === "ArrowUp" ? "up" : "down");
  else if (e.key === "Backspace" || e.key === "Delete")
    editRows(view, s, "delete");
  else if (
    e.key === "Escape" ||
    (e.key === "Enter" && !mod) ||
    e.key === "ArrowLeft" ||
    e.key === "ArrowRight"
  ) {
    const end = e.key === "ArrowRight" || (e.key === "Enter" && s.head > s.anchor);
    view.dispatch(
      view.state.tr.setSelection(
        Selection.findFrom(end ? s.$to : s.$from, end ? -1 : 1, true) ??
        Selection.near(end ? s.$to : s.$from, end ? 1 : -1),
      ),
    );
  } else return false;
  e.preventDefault();
  return true;
}
