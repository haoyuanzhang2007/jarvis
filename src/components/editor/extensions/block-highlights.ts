import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { AllSelection, Plugin, PluginKey, TextSelection, type Selection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { WholeBlockSelection } from "../whole-block-selection";
import { MarqueeRows } from "../marquee-rows";
import { ListSelection } from "../list-selection";

export const blockHighlightsKey = new PluginKey<DecorationSet>("blockHighlights");

/** UI-only decorations survive ProseMirror redrawing a node. They never enter
 * the stored document, undo history, collaborative updates or the clipboard. */
export function highlightBlocks(doc: PMNode, range: string[] | WholeBlockSelection) {
  const selected = Array.isArray(range) ? new Set(range) : null;
  const from = range instanceof WholeBlockSelection ? range.from : 0;
  const to = range instanceof WholeBlockSelection ? range.to : doc.content.size;
  if (selected && !selected.size) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!selected || (node.attrs.id && selected.has(node.attrs.id))) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: "latent-block-selected" }));
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

/** The text highlight skips non-editable views. Mark only the atomic blocks
 * a cut will remove, keeping the native endpoints and the block menu separate. */
export function selectionHighlights(doc: PMNode, selection: Selection) {
  if (selection instanceof WholeBlockSelection) return highlightBlocks(doc, selection);
  const { from, to, $from, $to } = selection;
  if (selection instanceof MarqueeRows) {
    return DecorationSet.create(doc, selection.rows().map(({from,to}) =>
      Decoration.node(from,to,{class:"latent-block-selected"})));
  }
  if (selection instanceof ListSelection) {
    const rows: Decoration[] = [];
    for (let i = $from.index(); i < $to.index(); i++) {
      rows.push(Decoration.node($from.posAtIndex(i), $from.posAtIndex(i + 1), { class: "latent-block-selected" }));
    }
    return DecorationSet.create(doc, rows);
  }
  if (!(selection instanceof AllSelection) &&
      (!(selection instanceof TextSelection) || selection.empty || $from.sameParent($to)))
    return DecorationSet.empty;
  const decorations: Decoration[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isBlock && node.isAtom && pos >= from && pos + node.nodeSize <= to) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: "latent-range-atom" }));
      return false;
    }
    return !node.isTextblock;
  });
  return DecorationSet.create(doc, decorations);
}

export const BlockHighlights = Extension.create({
  name: "blockHighlights",
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: blockHighlightsKey,
      state: {
        init: (_, state) => selectionHighlights(state.doc, state.selection),
        apply(tr, previous) {
          if (!tr.selectionSet && !tr.docChanged) return previous;
          return selectionHighlights(tr.doc, tr.selection);
        },
      },
      props: { decorations: state => blockHighlightsKey.getState(state) },
    })];
  },
});
