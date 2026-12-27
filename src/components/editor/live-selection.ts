import type { EditorView } from "@tiptap/pm/view";
import { TextSelection } from "@tiptap/pm/state";

/** A key can arrive before the browser reports selectionchange after a
 * click or drag. Read both ends while focus still belongs to this editor. A
 * toolbar, cell selection, node selection or another view keeps its own range. */
export function liveTextSelection(view: EditorView) {
  const { selection, doc } = view.state;
  if (!(selection instanceof TextSelection) || !view.hasFocus())
    return selection;
  const live = view.dom.ownerDocument.getSelection();
  if (
    !live?.anchorNode ||
    !live.focusNode ||
    !view.dom.contains(live.anchorNode) ||
    !view.dom.contains(live.focusNode)
  )
    return selection;

  const anchor = view.posAtDOM(live.anchorNode, live.anchorOffset);
  const head = view.posAtDOM(live.focusNode, live.focusOffset);
  if (
    (anchor === selection.anchor && head === selection.head) ||
    anchor < 0 ||
    head < 0 ||
    anchor > doc.content.size ||
    head > doc.content.size
  )
    return selection;
  return TextSelection.between(doc.resolve(anchor), doc.resolve(head));
}

/** Commit a quick deselection on mouseup or sync before the first keystroke.
 * Never override a newer editor selection, composition or node selection. */
export function syncPointerSelection(
  view: EditorView,
  previous: EditorView["state"]["selection"],
) {
  if (view.composing || !view.editable || view.state.selection !== previous)
    return;
  const next = liveTextSelection(view);
  if (previous.eq(next)) return;
  view.dispatch(
    view.state.tr
      .setSelection(next)
      .setMeta("pointer", true)
      .setMeta("addToHistory", false),
  );
}
