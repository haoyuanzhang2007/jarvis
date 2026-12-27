import { closeHistory } from "@tiptap/pm/history";
import { Selection, type EditorState } from "@tiptap/pm/state";
import { equationNodeMatches, type EquationDraft } from "@/lib/equation-editing";
import type { EditorView } from "@tiptap/pm/view";
import { EQUATION_EVENT, type EquationRequest } from "@/lib/editor-events";
import { selectionMenuKey } from "./selection-actions";

/** Turning a paragraph into display math must replace the whole block. Do
 * not flatten a mention, a child block, or an incompatible list item. */
export function equationBlock(state: EditorState, at?: number) {
  const {
    doc,
    selection: { $from, $to },
    schema,
  } = state;
  const type = schema.nodes.blockMath;
  if (!type) return null;
  if (at === undefined) {
    if (!$from.depth || !$from.sameParent($to)) return null;
    at = $from.before();
  }
  if (at < 0 || at >= doc.content.size) return null;
  const point = doc.resolve(at);
  const node = point.nodeAfter;
  if (
    !node?.isTextblock ||
    !["paragraph", "heading", "codeBlock"].includes(node.type.name) ||
    node.content.content.some((n) => !n.isText) ||
    !point.parent.canReplaceWith(point.index(), point.index() + 1, type)
  )
    return null;
  return {
    from: at,
    to: at + node.nodeSize,
    latex: node.textContent,
    attrs: node.attrs,
  };
}

export function requestBlockEquation(view: EditorView, at?: number) {
  const block = equationBlock(view.state, at);
  if (!block || !view.editable) return;
  const { from, to, latex } = block;
  view.dispatch(view.state.tr.setMeta(selectionMenuKey, "hide"));
  window.dispatchEvent(
    new CustomEvent<EquationRequest>(EQUATION_EVENT, {
      detail: { owner: view.dom, kind: "block", from, to, latex },
    }),
  );
}

/** Pointer-down opens the popover before ProseMirror can move its caret.
 * Resume beside the equation without revealing a stale selection elsewhere. */
export function finishEquationEdit(state: EditorState, draft: EquationDraft, value: string) {
  const { pos, kind } = draft;
  if (pos === null || pos < 0 || pos >= state.doc.content.size) return null;
  const node = state.doc.nodeAt(pos);
  if (!node || !equationNodeMatches(kind, node)) return null;

  const tr = state.tr;
  // Dismissing an unchanged draft must not save, trim or add an undo step.
  if (draft.latex !== draft.original && value !== node.attrs.latex) {
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, latex: value }, node.marks);
  }
  return tr.setSelection(Selection.near(tr.doc.resolve(pos + node.nodeSize)));
}

export function replaceEquationBlock(
  state: EditorState,
  range: { from: number; to: number },
  latex: string,
) {
  const block = equationBlock(state, range.from);
  if (!block || block.to !== range.to || !latex.trim()) return null;
  const node = state.schema.nodes.blockMath.create({ ...block.attrs, latex });
  return closeHistory(state.tr)
    .replaceWith(block.from, block.to, node)
    .scrollIntoView();
}
