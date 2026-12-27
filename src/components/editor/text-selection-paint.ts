import type { Editor } from "@tiptap/core";
import { isFormatRange } from "./selection-menu-timing";

// Turbopack's CSS parser rejects ::highlight in imported stylesheets.
export const selectionPaintRule =
  "@media (forced-colors: none) { ::highlight(jarvis-text) { background-color: var(--editor-text-selection); } }";

// WebKit fills the space between blocks (including the list gutter) when
// painting a single selection. Split only the paint, never the live selection.
export function watchTextSelection(editor: Editor) {
  const root = editor.view.dom;
  const host = root.parentElement;
  if (!host || typeof Highlight !== "function" || !CSS.highlights) return;
  const doc = root.ownerDocument;
  const name = "jarvis-text";
  const paint = new Highlight();

  function clear() {
    if (CSS.highlights.get(name) === paint) CSS.highlights.delete(name);
    paint.clear();
    host?.removeAttribute("data-text-selection");
  }

  function sync() {
    const selection = doc.getSelection();
    if (editor.isDestroyed || !isFormatRange(editor.state.selection) ||
        !selection?.rangeCount || selection.isCollapsed ||
        !root.contains(selection.anchorNode) || !root.contains(selection.focusNode) ||
        root.classList.contains("ProseMirror-hideselection")) {
      if (paint.size) clear();
      return;
    }

    const range = selection.getRangeAt(0);
    const { startContainer, endContainer, startOffset, endOffset } = range;
    const walker = doc.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    // Start at the selection, even when the common ancestor is a long document.
    walker.currentNode = startContainer;
    let node: Node | null = startContainer.nodeType === Node.TEXT_NODE ? startContainer : walker.nextNode();
    paint.clear();
    while (node && range.comparePoint(node, 0) <= 0) {
      if (range.intersectsNode(node) && !node.parentElement?.closest('[contenteditable="false"]')) {
        const from = node === startContainer ? startOffset : 0;
        const to = node === endContainer ? endOffset : (node as Text).length;
        if (from < to) {
          const part = doc.createRange();
          part.setStart(node, from);
          part.setEnd(node, to);
          paint.add(part);
        }
      }
      if (node === endContainer) break;
      node = walker.nextNode();
    }
    if (!paint.size) return clear();
    if (CSS.highlights.get(name) !== paint) {
      CSS.highlights.set(name, paint);
      host?.setAttribute("data-text-selection", "");
    }
  }

  // A handle can switch to NodeSelection without changing the DOM range
  // while focus is inside the menu. Discard the previous text paint then.
  editor.on("selectionUpdate", sync);
  doc.addEventListener("selectionchange", sync);
  return () => {
    editor.off("selectionUpdate", sync);
    doc.removeEventListener("selectionchange", sync);
    clear();
  };
}
