import { Node, mergeAttributes } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { collapseIndent } from "../indent-edit";

export const IndentGroup = Node.create({
  name: "indentGroup",
  group: "block",
  content: "block+",
  defining: true,
  parseHTML() {
    return [{ tag: "div[data-indent-group]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-indent-group": "",
        class: "latent-indent",
      }),
      0,
    ];
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction(transactions, _prev, state) {
          if (!transactions.some((t) => t.docChanged)) return null;
          const positions: number[] = [];
          state.doc.descendants((node, pos) => {
            if (node.type.name === "indentGroup" && node.childCount === 1)
              positions.push(pos);
            return !node.isTextblock;
          });
          if (!positions.length) return null;
          const tr = state.tr;
          for (const pos of positions.reverse()) {
            const group = tr.doc.nodeAt(pos);
            if (
              !group ||
              group.type.name !== "indentGroup" ||
              group.childCount !== 1
            )
              continue;
            tr.replaceWith(
              pos,
              pos + group.nodeSize,
              collapseIndent(group, group.content.content),
            );
          }
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});
