import type { Editor, EditorEvents } from "@tiptap/core";
import { NodeSelection, type Selection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { openSelectionMenu, selectionMenuKey } from "./selection-actions";

// Leave one or two frames for the selection to paint and Floating UI to place
// the menu. A double-click generally finishes sooner than dragging a range.
const settleMs = 260;
const wordMs = 180;

export function isFormatRange(selection: Selection) {
  return selection.visible !== false && !selection.empty &&
    !(selection instanceof NodeSelection) && !(selection instanceof CellSelection);
}

/** A pause with the button held is still part of the gesture. Tiptap's own
 * update delay runs from the last transaction, which can precede release by
 * an arbitrary amount. Keep the portal detached until the gesture settles. */
export function watchSelectionMenu(editor: Editor, menu: HTMLElement) {
  const root = editor.view.dom;
  const doc = root.ownerDocument;
  const win = doc.defaultView!;
  let pointer: number | undefined;
  let timer: number | undefined;
  let delay = settleMs;

  function cancel() {
    win.clearTimeout(timer);
    timer = undefined;
  }
  function reset() {
    pointer = undefined;
    delay = settleMs;
    cancel();
  }
  function eligible() {
    return pointer === undefined && !doc.body?.dataset.dragging && !menu.isConnected && !editor.isDestroyed &&
      isFormatRange(editor.state.selection) && editor.isEditable && editor.isFocused &&
      !editor.view.composing && editor.view.hasFocus();
  }
  function schedule() {
    cancel();
    if (!eligible()) return;
    const { selection } = editor.state;
    timer = win.setTimeout(() => {
      timer = undefined;
      delay = settleMs;
      if (eligible() && selection.eq(editor.state.selection)) openSelectionMenu(editor);
    }, delay);
  }
  function down(event: PointerEvent) {
    reset();
    if (event.button !== 0 || !root.contains(event.target as Node)) return;
    pointer = event.pointerId;
    if (menu.isConnected && !editor.isDestroyed) editor.commands.setMeta(selectionMenuKey, "hide");
  }
  function up(event: PointerEvent) {
    if (pointer !== event.pointerId) return;
    pointer = undefined;
    schedule();
  }
  function doubleClick() {
    // Chromium may deliver the word's selectionchange after dblclick.
    // Keep the shorter interval through that final editor transaction.
    delay = wordMs;
    schedule();
  }
  function keydown(event: KeyboardEvent) {
    delay = settleMs;
    if (event.key === "Escape") cancel();
  }
  function transaction({ transaction }: EditorEvents["transaction"]) {
    // Explicit actions (link, comment, inline AI) own their own focus and
    // timing. A pending automatic open must never follow one of them.
    const action = transaction.getMeta(selectionMenuKey);
    if (action === "hide" || action === "show") cancel();
  }
  function changed({ transaction }: EditorEvents["selectionUpdate"]) {
    if (transaction.getMeta(selectionMenuKey) !== "hide") schedule();
  }
  const listeners = new AbortController();
  const { signal } = listeners;
  doc.addEventListener("pointerdown", down, { capture: true, signal });
  win.addEventListener("pointerup", up, { capture: true, signal });
  win.addEventListener("pointercancel", reset, { capture: true, signal });
  win.addEventListener("blur", reset, { signal });
  root.addEventListener("dblclick", doubleClick, { signal });
  root.addEventListener("keydown", keydown, { capture: true, signal });
  root.addEventListener("compositionstart", cancel, { signal });
  editor.on("selectionUpdate", changed);
  editor.on("transaction", transaction);
  editor.on("blur", cancel);
  return () => {
    reset();
    listeners.abort();
    editor.off("selectionUpdate", changed);
    editor.off("transaction", transaction);
    editor.off("blur", cancel);
  };
}
