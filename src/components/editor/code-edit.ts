import { InputRule } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { findCodeLanguage } from "@/lib/code-languages";
import { separateEdit } from "./edit-history";

function codeSelection({ selection }: EditorState) {
  const { $from, $to } = selection;
  return selection instanceof TextSelection && $from.sameParent($to) &&
    $from.parent.type.name === "codeBlock" ? selection : null;
}

function lineStart(source: string, at: number) {
  return at ? source.lastIndexOf("\n", at - 1) + 1 : 0;
}

/** Tab acts on complete lines. A selection ending at column zero does not
 * include that line. Code has no marks, so even a long selection needs only
 * one replacement, with explicit mapping for both selection directions. */
export function indentCode(state: EditorState, outdent: boolean, tabSize = 4) {
  const selection = codeSelection(state);
  if (!selection) return null;
  const { $from, $to, empty } = selection;
  const source = $from.parent.textContent;
  const start = lineStart(source, $from.parentOffset);
  const stop = source.indexOf("\n", $to.parentOffset - (empty ? 0 : 1));
  const end = stop < 0 ? source.length : stop;
  const lines = source.slice(start, end).split("\n");
  const base = $from.start();
  let pos = base + start, anchor = selection.anchor, head = selection.head;
  const next = lines.map(line => {
    const remove = !outdent ? 0 : line.startsWith("\t") ? 1 :
      Math.min(tabSize, line.match(/^ */)![0].length);
    const delta = outdent ? -remove : 1;
    if (selection.anchor >= pos) anchor += Math.max(pos - selection.anchor, delta);
    if (selection.head >= pos) head += Math.max(pos - selection.head, delta);
    pos += line.length + 1;
    return outdent ? line.slice(remove) : "\t" + line;
  }).join("\n");
  const tr = state.tr;
  if (outdent && next.length === end - start) return tr;
  tr.insertText(next, base + start, base + end);
  tr.setSelection(TextSelection.create(tr.doc, anchor, head));
  return separateEdit(tr).scrollIntoView();
}

// The language hint is ephemeral. A saved block, a paste or a cursor move
// must never reinterpret an existing line as a fence.
const fence = new PluginKey<boolean>("freshCodeFence");

export function immediateCodeFence() {
  return new InputRule({
    find: /^\x60{3}$/,
    handler({ state, range }) {
      const pos = state.doc.resolve(range.from);
      const code = state.schema.nodes.codeBlock;
      if (!code || pos.parent.type.name !== "paragraph" || pos.parentOffset ||
          range.to !== pos.end() || !pos.node(-1).canReplaceWith(pos.index(-1), pos.indexAfter(-1), code))
        return null;
      const tr = state.tr.delete(range.from, range.to);
      tr.setBlockType(range.from, range.from, code, { id: pos.parent.attrs.id });
      separateEdit(tr).setMeta(fence, true);
    },
  });
}

function finishLanguage(state: EditorState) {
  if (!fence.getState(state)) return null;
  const { $from } = state.selection;
  const language = findCodeLanguage($from.parent.textContent);
  if (!language) return null;
  const tr = state.tr.delete($from.start(), $from.end());
  tr.setNodeAttribute($from.before(), "language", language.value);
  return separateEdit(tr).setMeta(fence, false);
}

export function codeFencePlugin() {
  return new Plugin<boolean>({
    key: fence,
    state: {
      init: () => false,
      apply(tr, active, previous) {
        const meta = tr.getMeta(fence);
        if (meta !== undefined) return meta;
        if (!active || tr.getMeta("paste") || tr.getMeta("uiEvent") ||
            tr.getMeta("composition") || tr.getMeta("blur")) return false;
        const { $from, empty } = tr.selection;
        if (!empty || $from.parent.type.name !== "codeBlock" || $from.parent.attrs.language ||
            $from.start() !== previous.selection.$from.start() ||
            $from.parentOffset !== $from.parent.content.size || $from.parentOffset > 32) return false;
        const text = $from.parent.textContent;
        return /^[\w+#.-]*$/.test(text) && text.startsWith(previous.selection.$from.parent.textContent);
      },
    },
    props: {
      handleTextInput(view, from, to, text) {
        if (text !== " " || view.composing || !view.editable || from !== to ||
            from !== view.state.selection.from) return false;
        const tr = finishLanguage(view.state);
        if (!tr) return false;
        view.dispatch(tr);
        return true;
      },
    },
  });
}

export function codeReturn(state: EditorState) {
  const selection = codeSelection(state);
  if (!selection) return null;
  const language = finishLanguage(state);
  if (language) return language;
  const { $from } = selection;
  const source = $from.parent.textContent;
  const prefix = source.slice(lineStart(source, $from.parentOffset), $from.parentOffset);
  const indent = prefix.match(/^[ \t]*/)![0];
  return state.tr.insertText("\n" + indent).scrollIntoView();
}
