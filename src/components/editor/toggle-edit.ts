import type { Command } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import {
  NodeSelection,
  Selection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";

type Toggle = { node: PMNode; pos: number };
function enclosingToggle(
  selection: Selection,
  titleOnly = false,
): Toggle | null {
  if (
    selection instanceof NodeSelection &&
    selection.node.type.name === "toggle"
  )
    return { node: selection.node, pos: selection.from };
  const { $from, $to } = selection;
  for (let d = $from.sharedDepth($to.pos); d > 0; d--) {
    const node = $from.node(d);
    if (node.type.name !== "toggle") continue;
    if (
      titleOnly &&
      !(node.attrs.titleFirst && $from.index(d) === 0 && $to.index(d) === 0)
    )
      return null;
    return { node, pos: $from.before(d) };
  }
  return null;
}

/** The first paragraph of a new toggle is its editable title. Existing toggles
 * keep their summary attribute until the user explicitly converts them. */
export function wrapToggle(tr: Transaction): boolean {
  const { $from, $to } = tr.selection;
  const range = $from.blockRange($to);
  const { toggle, paragraph } = tr.doc.type.schema.nodes;
  if (
    !range ||
    !toggle ||
    !paragraph ||
    !range.parent.canReplaceWith(range.startIndex, range.endIndex, toggle)
  )
    return false;
  const blocks = tr.doc.slice(range.start, range.end).content;
  const first = blocks.firstChild;
  if (!first) return false;
  const title = first.isTextblock
    ? paragraph.create({ ...first.attrs, id: null }, first.content)
    : paragraph.create();
  const contents = first.isTextblock
    ? blocks.replaceChild(0, title)
    : Fragment.from(title).append(blocks);
  if (!toggle.validContent(contents) || !paragraph.validContent(title.content))
    return false;
  const next = toggle.create(
    {
      open: true,
      titleFirst: true,
      id: first.isTextblock ? first.attrs.id : null,
    },
    contents,
  );
  const offset = Math.max(
    0,
    Math.min(title.content.size, $from.pos - range.start - 1),
  );
  tr.replaceWith(range.start, range.end, next);
  tr.setSelection(TextSelection.create(tr.doc, range.start + 2 + offset));
  return true;
}

export function unwrapToggle(tr: Transaction): boolean {
  const current = enclosingToggle(tr.selection, true);
  if (!current) return false;
  const { node, pos } = current;
  const p = tr.doc.type.schema.nodes.paragraph;
  const first = node.firstChild;
  let content = node.content;
  if (!node.attrs.titleFirst && node.attrs.summary) {
    const title = p.create(
      { id: node.attrs.id },
      tr.doc.type.schema.text(String(node.attrs.summary)),
    );
    content = Fragment.from(title).append(content);
  } else if (first && first.isTextblock) {
    const title = first.type.create(
      { ...first.attrs, id: node.attrs.id ?? first.attrs.id },
      first.content,
    );
    content = content.replaceChild(0, title);
  }
  const at = tr.doc.resolve(pos);
  if (!at.parent.canReplace(at.index(), at.index() + 1, content)) return false;
  const { from, to } = tr.selection;
  tr.replaceWith(pos, pos + node.nodeSize, content);
  if (
    node.attrs.titleFirst &&
    first?.isTextblock &&
    from >= pos + 2 &&
    to <= pos + first.nodeSize
  ) {
    tr.setSelection(TextSelection.create(tr.doc, from - 1, to - 1));
  } else tr.setSelection(Selection.near(tr.doc.resolve(pos + 1)));
  return true;
}

/** Explicit transforms applied on the title must not turn the first child
 * into a hidden second wrapper. Lift all children before styling the title. */
export const prepareTransform: Command = ({ tr }) => {
  unwrapToggle(tr);
  return true;
};
export const turnIntoToggle: Command = ({ tr }) =>
  unwrapToggle(tr) || wrapToggle(tr);

export function toggleOpen(
  tr: Transaction,
  pos: number,
  open: boolean,
): boolean {
  const node = tr.doc.nodeAt(pos);
  if (!node || node.type.name !== "toggle" || node.attrs.open === open)
    return false;
  const { from, to } = tr.selection;
  const end = pos + node.nodeSize;
  tr.setNodeAttribute(pos, "open", open);
  if (!open && from > pos && to < end) {
    if (node.attrs.titleFirst && node.firstChild?.isTextblock) {
      const titleEnd = pos + node.firstChild.nodeSize;
      if (to > titleEnd)
        tr.setSelection(TextSelection.create(tr.doc, titleEnd));
    } else tr.setSelection(NodeSelection.create(tr.doc, pos));
  }
  return true;
}

function insertBody(tr: Transaction, { node, pos }: Toggle) {
  const at =
    pos + 1 + (node.attrs.titleFirst ? (node.firstChild?.nodeSize ?? 0) : 0);
  if (!node.attrs.open) toggleOpen(tr, pos, true);
  if (node.childCount === (node.attrs.titleFirst ? 1 : 0))
    tr.insert(at, tr.doc.type.schema.nodes.paragraph.create());
  tr.setSelection(Selection.near(tr.doc.resolve(at + 1))).scrollIntoView();
  return true;
}
export function focusToggleBody(tr: Transaction, pos: number) {
  const node = tr.doc.nodeAt(pos);
  return !!node && node.type.name === "toggle" && insertBody(tr, { node, pos });
}

function afterToggle(tr: Transaction, { node, pos }: Toggle, content: PMNode) {
  const end = pos + node.nodeSize;
  const $end = tr.doc.resolve(end);
  if (!$end.parent.canReplaceWith($end.index(), $end.index(), content.type))
    return false;
  tr.insert(end, content);
  tr.setSelection(Selection.near(tr.doc.resolve(end + 1))).scrollIntoView();
  return true;
}

export function toggleKey(
  tr: Transaction,
  key:
    | "Enter"
    | "Backspace"
    | "Tab"
    | "Shift-Tab"
    | "ArrowDown"
    | "ArrowRight"
    | "Delete",
) {
  const current = enclosingToggle(tr.selection);
  if (!current || !tr.selection.empty) return false;
  const { node, pos } = current;
  const { $from } = tr.selection;
  if (
    !node.attrs.titleFirst ||
    !$from.parent.isTextblock ||
    $from.depth <= 1 ||
    $from.node(-1) !== node
  )
    return false;
  const i = $from.index(-1);
  const p = tr.doc.type.schema.nodes.paragraph;
  const empty = !$from.parent.content.size;
  if (i > 0) {
    const last = i === node.childCount - 1;
    if ($from.parent.type !== p) return false;
    // An empty body paragraph is still a line inside this toggle. ProseMirror's
    // liftEmptyBlock would otherwise silently leave it on a second Return.
    if (key === "Enter" && empty) {
      tr.split($from.pos, 1, [{ type: p }]);
      tr.setSelection(TextSelection.create(tr.doc, $from.pos + 2)).scrollIntoView();
      return true;
    }
    // A sole child joins the title, and interior rows join the preceding row.
    // At the end of a multi-row body, Backspace outdents one level instead.
    if (
      !last ||
      (key !== "Shift-Tab" && !(key === "Backspace" && i > 1 && !$from.parentOffset))
    )
      return false;
    const start = $from.before();
    const end = $from.after();
    if (!afterToggle(tr, current, $from.parent)) return false;
    tr.delete(start, end);
    tr.setSelection(TextSelection.create(tr.doc, tr.selection.from + $from.parentOffset));
    return true;
  }
  if (
    (key === "Backspace" && $from.parentOffset === 0) ||
    key === "Shift-Tab" ||
    (key === "Enter" && empty)
  )
    return unwrapToggle(tr);
  if (key === "Tab") return insertBody(tr, current);
  const atEnd = $from.parentOffset === $from.parent.content.size;
  if (
    !node.attrs.open &&
    atEnd &&
    ["ArrowDown", "ArrowRight", "Delete"].includes(key)
  ) {
    if (key === "Delete") return true;
    const next = Selection.findFrom(
      tr.doc.resolve(pos + node.nodeSize),
      1,
      true,
    );
    if (next) tr.setSelection(next).scrollIntoView();
    return true;
  }
  if (key !== "Enter") return false;
  if (!node.attrs.open) {
    const rest = $from.parent.content.cut($from.parentOffset);
    const next = node.type.create(
      { titleFirst: true, open: false },
      p.create(null, rest),
    );
    if (!afterToggle(tr, current, next)) return false;
    if (!atEnd) tr.delete($from.pos, $from.end());
    return true;
  }
  if (atEnd && node.childCount === 1) return insertBody(tr, current);
  tr.split($from.pos, 1, [{ type: p }]);
  tr.setSelection(TextSelection.create(tr.doc, $from.pos + 2)).scrollIntoView();
  return true;
}
