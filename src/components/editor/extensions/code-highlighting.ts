import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Node } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { common, createLowlight } from "lowlight";

const grammar = createLowlight(common);
type Token = ReturnType<typeof grammar.highlight>["children"][number];
type Span = { from: number; to: number; classes: string };
export const highlightKey = new PluginKey<DecorationSet>("latent-code-highlights");

/** The syntax tree contains the original text interleaved with nested classes.
 * Keep offsets in UTF-16 like ProseMirror, relative to the start of the code. */
function tokenize(node: Node): Span[] {
  const language: unknown = node.attrs.language;
  const source = node.textContent;
  if (!source) return [];
  const tree = typeof language === "string" && grammar.registered(language)
    ? grammar.highlight(language, source)
    : grammar.highlightAuto(source);
  const spans: Span[] = [];
  let offset = 0;
  function visit(token: Token, classes: string) {
    if (token.type === "text") {
      const from = offset;
      offset += token.value.length;
      if (classes && offset > from) spans.push({ from, to: offset, classes });
    } else if (token.type === "element") {
      const names = token.properties.className;
      const own = Array.isArray(names) ? names.join(" ") : "";
      const next = own ? (classes ? classes + " " + own : own) : classes;
      for (const child of token.children) visit(child, next);
    }
  }
  for (const token of tree.children) visit(token, "");
  return spans;
}

/** An editor installs this only after it mounts a code block. Immutable PM
 * nodes keep their tokens through surrounding edits, moves, and undo. */
export function codeHighlighting() {
  const cache = new WeakMap<Node, Span[]>();
  function decorations(doc: Node) {
    const marks: Decoration[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name !== "codeBlock") return !node.isTextblock;
      let spans = cache.get(node);
      if (!spans) {
        spans = tokenize(node);
        cache.set(node, spans);
      }
      const start = pos + 1;
      for (const span of spans) {
        marks.push(Decoration.inline(start + span.from, start + span.to, { class: span.classes }));
      }
      return false;
    });
    return DecorationSet.create(doc, marks);
  }
  return new Plugin<DecorationSet>({
    key: highlightKey,
    state: {
      init: (_, state) => decorations(state.doc),
      apply: (tr, previous) => tr.docChanged ? decorations(tr.doc) : previous,
    },
    props: { decorations: state => highlightKey.getState(state) },
  });
}
