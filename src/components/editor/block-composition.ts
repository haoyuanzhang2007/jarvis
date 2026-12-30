import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { defaultBlockIdFactory } from "./extensions/block-ids";
import { replaceSelectedBlocks, resumeAfterBookmark, WholeBlockSelection } from "./whole-block-selection";

// An IME needs an editable text position even if a bookmark is selected.
// The draft precedes a deliberate selection, or follows a newly created
// bookmark. Never put a candidate string into saved content or undo history.
type Pending = { range: WholeBlockSelection; id: string };
const composing = new PluginKey<Pending | null>("blockComposition");

function temporary(tr: Transaction) {
  return tr.setMeta("addToHistory", false).setMeta("preventUpdate", true);
}

function draftAt(range: WholeBlockSelection) {
  const node = range.justInserted ? range.$to.nodeAfter : range.$from.nodeBefore;
  if (node?.type.name !== "paragraph") return null;
  const from = range.justInserted ? range.to : range.from - node.nodeSize;
  return { node, from, to: from + node.nodeSize };
}

export function startBlockComposition(state: EditorState) {
  const range = state.selection;
  if (!(range instanceof WholeBlockSelection)) return null;
  if (range.justInserted && !resumeAfterBookmark(state)) return null;
  const id = defaultBlockIdFactory();
  const draft = state.schema.nodes.paragraph.create({ id });
  const at = range.justInserted ? range.to : range.from;
  const tr = temporary(state.tr.insert(at, draft));
  return tr.setSelection(TextSelection.create(tr.doc, at + 1))
    .setStoredMarks([]).setMeta(composing, { range, id });
}

// Exclude pre-edit text even if another block receives a preview update.
export function committedDocument(state: EditorState) {
  const pending = composing.getState(state);
  if (!pending) return state.doc;
  const draft = draftAt(pending.range);
  return draft && draft.node.attrs.id === pending.id
    ? state.tr.delete(draft.from, draft.to).doc
    : state.doc;
}

export function finishBlockComposition(view: EditorView, pending = composing.getState(view.state)) {
  if (!pending || view.isDestroyed || composing.getState(view.state)?.id !== pending.id) return;
  const { range, id } = composing.getState(view.state)!;
  const draft = draftAt(range);
  if (!draft || draft.node.attrs.id !== id) return;
  const text = draft.node.textContent;
  // Drop the temporary input outside history, then record a single real
  // replacement. Cancelling a candidate must not consume an undo step.
  const tr = temporary(view.state.tr.delete(draft.from, draft.to));
  const selection = range.map(tr.doc, tr.mapping);
  if (!(selection instanceof WholeBlockSelection)) return;
  view.dispatch(tr.setMeta(composing, null).setSelection(text ? selection : selection.resume));
  if (text) {
    const commit = replaceSelectedBlocks(view.state, text);
    if (commit) view.dispatch(commit);
  }
}

export function blockCompositionPlugin() {
  return new Plugin<Pending | null>({
    key: composing,
    state: {
      init: () => null,
      apply(tr, current) {
        const meta = tr.getMeta(composing);
        const prior: Pending | null = meta === undefined ? current : meta;
        if (!prior || !tr.docChanged) return prior;
        const range = prior.range.map(tr.doc, tr.mapping);
        if (!(range instanceof WholeBlockSelection) || draftAt(range)?.node.attrs.id !== prior.id) return null;
        return { ...prior, range };
      },
    },
    filterTransaction(tr, state) {
      if (tr.getMeta("composition") && composing.getState(state)) temporary(tr);
      return true;
    },
    props: {
      decorations(state) {
        const pending = composing.getState(state);
        if (!pending) return null;
        if (pending.range.justInserted) {
          const draft = draftAt(pending.range);
          const next = draft && state.doc.nodeAt(draft.to);
          if (!draft || next?.type.name !== "paragraph" || next.content.size) return null;
          return DecorationSet.create(state.doc, [
            Decoration.node(draft.to, draft.to + next.nodeSize, { style: "display: none" }),
          ]);
        }
        const hidden: Decoration[] = [];
        state.doc.nodesBetween(pending.range.from, pending.range.to, (node, pos) => {
          hidden.push(Decoration.node(pos, pos + node.nodeSize, { style: "display: none" }));
          return false;
        });
        return DecorationSet.create(state.doc, hidden);
      },
      handleDOMEvents: {
        compositionstart(view) {
          if (!view.editable || view.composing) return false;
          const tr = startBlockComposition(view.state);
          if (tr) view.dispatch(tr);
          return false;
        },
        compositionend(view) {
          const pending = composing.getState(view.state);
          // Let ProseMirror flush the final browser mutation first.
          if (pending) setTimeout(() => {
            if (!view.isDestroyed && !view.composing) finishBlockComposition(view, pending);
          }, 0);
          return false;
        },
      },
    },
  });
}

export const BlockComposition = Extension.create({
  name: "blockComposition",
  addProseMirrorPlugins: () => [blockCompositionPlugin()],
});
