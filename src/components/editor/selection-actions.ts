import type { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { TextSelection } from "@tiptap/pm/state";
import { EQUATION_EVENT, OPEN_BLOCK_MENU, type BlockMenuRequest } from "@/lib/editor-events";
import { isSuggesting } from "./extensions/suggestions";

export const selectionMenuKey = "latent-format-selection";

/** Use the end of the last selected line, including for a backwards drag. */
export function selectionReference(editor: Editor | null) {
  if (!editor || editor.isDestroyed) return null;
  const { view } = editor;
  const { selection } = view.state;
  if (!(selection instanceof TextSelection)) return null;
  const box = view.coordsAtPos(selection.to, -1);
  // If the toolbar flips upwards it must clear the first line, too.
  const top = Math.min(box.top, view.coordsAtPos(selection.from, 1).top);
  const point = new DOMRect(box.left, top, 1, Math.max(1, box.bottom - top));
  return { getBoundingClientRect: () => point, contextElement: view.dom };
}

export function openSelectionMenu(editor: Editor) {
  // BubbleMenu ignores positioning requests until the portal is attached.
  editor.commands.setMeta(selectionMenuKey, "show");
  editor.commands.setMeta(selectionMenuKey, "updatePosition");
}

export function suggestSelection(editor: Editor) {
  if (editor.isDestroyed || !editor.isEditable) return;
  // Keep the original selection intact so the next keystroke proposes a
  // replacement. The selection toolbar contracts to formatting controls.
  editor.chain().focus().setSuggesting(!isSuggesting(editor.state)).run();
}

export function inlineEquation(view: EditorView) {
  const { doc, selection: { from, to } } = view.state;
  view.dispatch(view.state.tr.setMeta(selectionMenuKey, "hide"));
  window.dispatchEvent(new CustomEvent(EQUATION_EVENT, {
    detail: { kind: "inline", owner: view.dom, latex: doc.textBetween(from, to, " "), from, to },
  }));
}

export function moreSelectionActions(view: EditorView, trigger: HTMLElement) {
  const { right, top } = trigger.getBoundingClientRect();
  const { $from, $to } = view.state.selection;
  if (!$from.depth) return;
  const pos = $from.before(1);
  const anchorId = $from.node(1).attrs.id;
  const headId = $to.depth ? $to.node(1).attrs.id : undefined;
  const range = anchorId && headId && anchorId !== headId ? { anchorId, headId } : undefined;
  view.dispatch(view.state.tr.setMeta(selectionMenuKey, "hide"));
  view.dom.dispatchEvent(new CustomEvent<BlockMenuRequest>(OPEN_BLOCK_MENU, {
    detail: { pos, x: right, y: top, range },
  }));
}

export function selectionShortcut(editor: Editor, event: KeyboardEvent) {
  if (!(event.metaKey || event.ctrlKey) || event.defaultPrevented ||
      event.isComposing || event.keyCode === 229 || editor.isDestroyed ||
      !editor.isEditable || editor.view.composing) return false;
  const key = event.key.toLowerCase();
  if (event.altKey && !event.shiftKey && (event.code === "Backslash" || key === "\\")) {
    return editor.commands.clearFormatting();
  }
  if (!(editor.state.selection instanceof TextSelection)) return false;
  if (event.shiftKey && event.altKey && (event.code === "KeyX" || key === "x")) {
    suggestSelection(editor);
    return true;
  }
  if (event.altKey) return false;
  if (event.shiftKey && (key === "x" || key === "s")) return editor.commands.toggleStrike();
  if (key === "e" && event.shiftKey && !editor.state.selection.empty) {
    inlineEquation(editor.view);
    return true;
  }
  if (key === "e" && !event.shiftKey) return editor.commands.toggleCode();
  return false;
}
