import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const blockHighlightsKey = new PluginKey<DecorationSet>("blockHighlights");

/** UI-only decorations survive ProseMirror redrawing a node. They never enter
 * the stored document, undo history, collaborative updates or the clipboard. */
export function highlightBlocks(doc: PMNode, ids: string[]) {
  if (!ids.length) return DecorationSet.empty;
  const selected = new Set(ids);
  const decorations: Decoration[] = [];
  doc.forEach((node, from) => {
    if (node.attrs.id && selected.has(node.attrs.id)) {
      decorations.push(Decoration.node(from, from + node.nodeSize, { class: "latent-block-selected" }));
    }
  });
  return DecorationSet.create(doc, decorations);
}

export const BlockHighlights = Extension.create({
  name: "blockHighlights",
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: blockHighlightsKey,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, previous) {
          const ids = tr.getMeta(blockHighlightsKey) as string[] | undefined;
          if (ids) return highlightBlocks(tr.doc, ids);
          return tr.docChanged ? DecorationSet.empty : previous;
        },
      },
      props: { decorations: state => blockHighlightsKey.getState(state) },
    })];
  },
});
