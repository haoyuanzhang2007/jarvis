import type { Node as PMNode } from "@tiptap/pm/model";
import type { Selection } from "@tiptap/pm/state";

/** Closed top-level ranges include Escape selections, a selected atom and
 * Select All. Text that merely spans multiple paragraphs stays a text range. */
export function replacesBlocks(selection: Selection) {
  return !selection.empty && selection.$from.depth === 0 && selection.$to.depth === 0;
}

/** Positions originate from hover and context-menu events, before later edits. */
export function nodeAtOffset(doc: PMNode, position: number | null) {
  if (position === null || !Number.isInteger(position) || position < 0 || position >= doc.content.size) return null;
  return doc.nodeAt(position);
}

/** A stale menu must not operate on a different node now at the same offset. */
export function liveBlockPosition(doc: PMNode, target: { pos: number; node: PMNode }) {
  return nodeAtOffset(doc, target.pos) === target.node ? target.pos : null;
}

/**
 * Resolve the move in the item's own list. A paragraph inside a list item
 * represents the item, so the checkbox, children and marks travel together.
 */
export function blockMove(doc: PMNode, pos: number, direction: -1 | 1) {
  const node = nodeAtOffset(doc, pos);
  if (!node) return null;
  const offset = doc.resolve(pos);
  let depth = 0;
  for (let d = offset.depth; d >= 1; d--) {
    const parent = offset.node(d).type.name;
    const title = parent === "indentGroup" || (parent === "toggle" && offset.node(d).attrs.titleFirst);
    if (title && offset.index(d) === 1 && direction === -1) return null;
    if ((title && offset.index(d) > 0) ||
        ["taskList","bulletList","orderedList","column","tableCell","tableHeader"].includes(parent)) {
      depth = d;
      break;
    }
  }
  const parent = offset.node(depth);
  const index = offset.index(depth);
  const sibling = index + direction;
  if (sibling < 0 || sibling >= parent.childCount) return null;
  const from = offset.posAtIndex(index, depth);
  const moving = parent.child(index);
  const delta = parent.child(sibling).nodeSize * direction;
  return { from, to: from + moving.nodeSize, insertAt: from + delta, node: moving };
}
