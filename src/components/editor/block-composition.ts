import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { isList } from "./list-edit";
import { selectedItem } from "./list-selection";
import { changeRows, MarqueeRows, typeOverRows } from "./marquee-rows";
import { defaultBlockIdFactory } from "./extensions/block-ids";
import { replaceSelectedBlocks, resumeAfterBookmark, WholeBlockSelection } from "./whole-block-selection";

// An IME needs an editable text position even if a bookmark is selected.
// The draft precedes a deliberate selection, or follows a newly created
// bookmark. Never put a candidate string into saved content or undo history.
type Range = WholeBlockSelection | MarqueeRows;
type Pending = { range: Range; id: string; protectedGroup: boolean };

// Only multiple rows of prose can be typed over. A newly added container
// can have more content than its visible text (e.g. inactive tab panels).
// Keep the single-block command and the new-bookmark continuation intact.
function structuralGroup(range: Range) {
  if (range instanceof MarqueeRows && range.picked) return true;
  const { $from, $to, from, to } = range;
  if ($from.sameParent($to) && $to.index() - $from.index() === 1) {
    const single = $from.nodeAfter;
    if (!single || !isList(single) || single.childCount < 2) return false;
  }
  let structural = false;
  $from.doc.nodesBetween(from, to, (node, pos) => {
    if (structural) return false;
    // Selection boundaries may sit inside a list or an editable container.
    // Only classify fully selected rows, never the unselected parent.
    if (pos < from || pos + node.nodeSize > to) return true;
    if (!node.isBlock) return false;
    const name = node.type.name;
    if (isList(node) || name === "listItem" || name === "taskItem") return true;
    if (name === "paragraph" || (name === "heading" && !node.attrs.toggleHeading)) return false;
    structural = true;
    return false;
  });
  return structural;
}

function blockRange(state: EditorState) {
  const { selection } = state;
  if (selection instanceof WholeBlockSelection || selection instanceof MarqueeRows) return selection;
  return selectedItem(selection) ? new MarqueeRows(selection.$anchor, selection.$head) : null;
}

export function replaceBlockInput(state: EditorState, text: string) {
  const range = blockRange(state);
  if (!range) return null;
  if (structuralGroup(range)) return temporary(state.tr);
  return range instanceof MarqueeRows ? typeOverRows(state, range, text) : replaceSelectedBlocks(state, text);
}

// WebKit can send a native beforeinput without the ProseMirror keymap
// immediately after committing an IME candidate. Preserve the same list
// boundaries and undo grouping as the hardware Delete key.
export function deleteBlockInput(state: EditorState) {
  const range = blockRange(state);
  if (!range) return null;
  const rows = range instanceof MarqueeRows ? range : new MarqueeRows(range.$anchor, range.$head);
  return changeRows(state, rows, "delete") ?? temporary(state.tr);
}

const composing = new PluginKey<Pending | null>("blockComposition");

function temporary(tr: Transaction) {
  return tr.setMeta("addToHistory", false).setMeta("preventUpdate", true);
}

function draftAt(range: Range) {
  const after = range instanceof WholeBlockSelection && range.justInserted;
  const node = after ? range.$to.nodeAfter : range.$from.nodeBefore;
  if (!node) return null;
  const line = isList(range.$from.parent) ? node.firstChild : node;
  if (line?.type.name !== "paragraph") return null;
  const from = after ? range.to : range.from - node.nodeSize;
  return { node, from, to: from + node.nodeSize };
}

// Keep one text position outside the composition range. On macOS, when
// the marked syllable is the only content of a list paragraph, WebKit can
// remove that paragraph and ProseMirror interprets it as a second item.
const listAnchor = "\u200b";

export function startBlockComposition(state: EditorState) {
  const range = blockRange(state);
  if (!range || composing.getState(state)) return null;
  const after = range instanceof WholeBlockSelection && range.justInserted;
  if (after && !resumeAfterBookmark(state)) return null;
  const id = defaultBlockIdFactory();
  const at = after ? range.to : range.from;
  const point = state.doc.resolve(at);
  // Identity belongs to the temporary sibling, not its replaceable paragraph.
  const list = isList(point.parent);
  const line = state.schema.nodes.paragraph.create(list ? null : { id },
    list ? state.schema.text(listAnchor) : null);
  const draft = list ? point.nodeAfter?.type.create({ id }, line) : line;
  if (!draft || !point.parent.canReplaceWith(point.index(), point.index(), draft.type)) return null;
  const tr = temporary(state.tr.insert(at, draft));
  return tr.setSelection(TextSelection.create(tr.doc, at + (list ? 2 + listAnchor.length : 1)))
    .setStoredMarks([]).setMeta(composing, { range, id, protectedGroup: structuralGroup(range) });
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
  const { range, id, protectedGroup } = composing.getState(view.state)!;
  const draft = draftAt(range);
  if (!draft || draft.node.attrs.id !== id) return;
  const raw = draft.node.textContent;
  const text = isList(range.$from.parent) && raw.startsWith(listAnchor)
    ? raw.slice(listAnchor.length)
    : raw;
  // Drop the temporary input outside history, then record a single real
  // replacement. Cancelling a candidate must not consume an undo step.
  const tr = temporary(view.state.tr.delete(draft.from, draft.to));
  const selection = range.map(tr.doc, tr.mapping);
  const blocks = selection instanceof WholeBlockSelection || selection instanceof MarqueeRows;
  const resume = !text && !protectedGroup && selection instanceof WholeBlockSelection ? selection.resume : selection;
  view.dispatch(tr.setMeta(composing, null).setSelection(resume));
  if (blocks && text && !protectedGroup) {
    const commit = replaceBlockInput(view.state, text);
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
        if (!(range instanceof WholeBlockSelection || range instanceof MarqueeRows) ||
            draftAt(range)?.node.attrs.id !== prior.id) return null;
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
        if (pending.protectedGroup) {
          // compositionstart is not cancelable on WebKit. Keep marked text
          // in a zero-height sibling. WebKit may replace an absolutely positioned
          // paragraph on deleteCompositionText, dropping the draft identity.
          const draft = draftAt(pending.range);
          if (!draft) return null;
          const { $anchor, $head, $from } = pending.range;
          const selected = pending.range instanceof MarqueeRows ? pending.range : new MarqueeRows($anchor, $head);
          const decorations = selected.rows().map(({ from, to }) =>
            Decoration.node(from, to, { class: "latent-block-selected" }));
          // A draft must neither count as an <ol> item nor introduce a
          // new gap before a formerly first row (li + li, p + p).
          decorations.push(Decoration.node(draft.from, draft.to, {
            style: "display: block; counter-increment: list-item 0; height: 0; min-height: 0; margin-block: 0; padding-block: 0; opacity: 0; pointer-events: none",
          }));
          if ($from.index() === 1 && $from.nodeAfter && (!$from.depth || isList($from.parent))) {
            decorations.push(Decoration.node($from.pos, $from.pos + $from.nodeAfter.nodeSize, {
              style: "margin-top: 0",
            }));
          }
          return DecorationSet.create(state.doc, decorations);
        }
        if (pending.range instanceof MarqueeRows) {
          return DecorationSet.create(state.doc, pending.range.rows().map(({from, to}) =>
            Decoration.node(from, to, { style:"display: none" })));
        }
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
