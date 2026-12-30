import type { EditorView } from "@tiptap/pm/view";
import { TextSelection } from "@tiptap/pm/state";

/** A key can arrive before the browser reports selectionchange after a
 * click, drag or arrow key. Read both ends while focus belongs to this editor. A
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
export function syncNativeSelection(
  view: EditorView,
  previous: EditorView["state"]["selection"],
  source: "pointer" | "navigation",
) {
  if (view.composing || !view.editable || view.state.selection !== previous)
    return;
  const next = liveTextSelection(view);
  if (previous.eq(next)) return;
  const tr = view.state.tr.setSelection(next).setMeta("addToHistory", false);
  if (source === "pointer") tr.setMeta("pointer", true);
  view.dispatch(tr);
}

export type PendingSelection = {
  previous: EditorView["state"]["selection"];
  source: "pointer" | "navigation";
};

/** A system menu or macOS accelerator can send the clipboard event directly,
 * without a second keydown or a final selectionchange. Resolve both ends
 * before ProseMirror serializes, deletes or parses against the old range. */
export function clipboardSelectionHandlers(
  pending: { current: PendingSelection | null },
  write?: (view: EditorView, event: ClipboardEvent) => boolean,
  paste?: (view: EditorView, event: ClipboardEvent) => boolean,
) {
  function sync(view: EditorView, event: ClipboardEvent) {
    if (event.defaultPrevented) return false;
    pending.current = null;
    syncNativeSelection(view, view.state.selection, "navigation");
    if (event.type === "paste") return paste?.(view, event) ?? false;
    return write?.(view, event) ?? false;
  }
  return { copy: sync, cut: sync, paste: sync };
}

/** The browser moves its selection after keydown, but it can delay sending
 * selectionchange until after the next key (including Enter, cut or paste).
 * Check only the first subsequent command. An intervening editor transaction
 * that set a new selection always wins. */
export function selectionBeforeKey(
  view: EditorView,
  event: KeyboardEvent,
  pending: PendingSelection | null,
): PendingSelection | null {
  if (!view.editable || view.composing || event.defaultPrevented ||
      event.isComposing || event.keyCode === 229) return null;
  if (["Meta", "Control", "Alt", "Shift"].includes(event.key)) return pending;
  if (pending) syncNativeSelection(view, pending.previous, pending.source);
  if (!(view.state.selection instanceof TextSelection) ||
      !/^(?:Arrow(?:Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(event.key))
    return null;
  return { previous: view.state.selection, source: "navigation" };
}
