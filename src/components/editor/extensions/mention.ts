import { pageRowId } from "../page-row";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Node, mergeAttributes } from "@tiptap/core";

/**
 * Inline @-mention atom. Stores `{ id, label, type }` so page mentions can be
 * indexed for backlinks. Rendered with a glyph + label (no node view needed for
 * an inline atom — keeps selection/copy behaviour predictable).
 */
export const Mention = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  selectable: false,
  atom: true,

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute("data-id") ?? element.getAttribute("id"),
      },
      pageId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-block-page"),
        renderHTML: (attrs) =>
          attrs.pageId ? { "data-block-page": attrs.pageId } : {},
      },
      // Keep the correlation in local JSON only. HTML copies are new mentions.
      dateValue: { default: null, rendered: false, parseHTML: () => null },
      mentionKey: { default: null, rendered: false, parseHTML: () => null },
      label: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute("data-label") ?? element.getAttribute("label"),
      },
      type: {
        default: "page",
        parseHTML: (element) => element.getAttribute("data-mention") || "page",
      },
    };
  },

  addProseMirrorPlugins() {
    const decorate = (doc: import("@tiptap/pm/model").Node) => {
      const rows: Decoration[] = [];
      doc.descendants((node, pos) => {
        if (!node.isTextblock) return true;
        if (pageRowId(node)) {
          rows.push(
            Decoration.node(pos, pos + node.nodeSize, {
              "data-page-link-row": "true",
            }),
          );
          // A bare space between flex items has no caret rectangle in WebKit.
          // Keep whitespace editable without adding marks to the saved content.
          if (node.childCount > 1) node.forEach((child, offset) => {
            if (!child.isText) return;
            const start = pos + 1 + offset;
            rows.push(Decoration.inline(start, start + child.nodeSize, { class: "page-row-space" }));
          });
        }
        return false;
      });
      return DecorationSet.create(doc, rows);
    };
    const plugin: Plugin<DecorationSet> = new Plugin<DecorationSet>({
      state: {
        init: (_, state) => decorate(state.doc),
        apply: (tr, previous) => (tr.docChanged ? decorate(tr.doc) : previous),
      },
      props: { decorations: (state) => plugin.getState(state) },
    });
    return [plugin];
  },

  parseHTML() {
    return [{ tag: "span[data-mention]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const type = String(node.attrs.type ?? "page");
    // Block references share the reference glyph used by the picker so the
    // inline chip matches its menu row; the `--block` class is an extra CSS
    // hook layered on the shared `.latent-mention` styles.
    const glyph =
      type === "agent" ? "@" : type === "block"
        ? "🔗"
        : type === "user"
          ? "👤"
          : type === "date"
            ? "🗓"
            : "📄";
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-mention": type,
        "data-id": node.attrs.id ?? "",
        "data-label": node.attrs.label ?? "",
        class:
          type === "block"
            ? "latent-mention latent-mention--block"
            : "latent-mention",
      }),
      `${glyph} ${String(node.attrs.label ?? "")}`,
    ];
  },

  renderText({ node }) {
    return `@${String(node.attrs.label ?? "")}`;
  },
});
