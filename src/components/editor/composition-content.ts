import type { EditorView } from "@tiptap/pm/view";

// Create this before the editor. WebKit can deliver mutations before input,
// and Tiptap reads the React wrapper in its own mutation callback. Observing
// only the affected hosts during the deletion avoids a permanent subtree
// observer. The input fallback also covers synchronous event delivery.
export function compositionContentGuard() {
  let repair: (() => void) | undefined;
  const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => repair?.());

  function clear() {
    if (!repair) return;
    repair = undefined;
    observer?.disconnect();
  }
  return {
    beforeInput(view: EditorView, event: InputEvent) {
      clear();
      if (event.inputType === "deleteCompositionText" && view.editable) {
        repair = watchDeletion(view, event, observer);
      }
    },
    input(event: InputEvent) {
      const restore = repair;
      clear();
      if (event.inputType === "deleteCompositionText") restore?.();
    },
    clear,
  };
}

type Mount = {
  parent: Element;
  child: Element;
  before: ChildNode | null;
  after: ChildNode | null;
};

// A native deletion can replace either the entire React wrapper or just
// the panel between two non-editable controls with <br>. Only remember the
// links React owns, not the document's paragraphs or their siblings.
function contentMounts(root: HTMLElement, content: Element) {
  const mounts: Mount[] = [];
  for (let slot: Element | null = content; slot && root.contains(slot);) {
    const host: Element | null = slot.closest(".react-renderer");
    if (!host || !root.contains(host)) break;
    const wrapper = host.firstElementChild;
    if (wrapper?.hasAttribute("data-node-view-wrapper") && wrapper.contains(slot)) {
      for (let child: Element = slot; child !== host && child.parentElement; child = child.parentElement) {
        mounts.push({ parent: child.parentElement, child, before: child.previousSibling, after: child.nextSibling });
      }
    }
    // A toggle may itself be the only block inside a callout.
    slot = host.parentElement?.closest("[data-node-view-content-react]") ?? null;
  }
  return mounts;
}

// Restore the detached contentDOM before insertFromComposition so the IME
// commits in the original view and keeps its native selection and undo group.
function watchDeletion(view: EditorView, event: InputEvent, observer: MutationObserver | null) {
  const target = event.getTargetRanges?.()[0];
  if (!target || target.collapsed) return;
  const { startContainer, startOffset, endContainer, endOffset } = target;
  const root = view.dom;
  const content = startContainer.parentElement?.closest("[data-node-view-content-react]");
  if (!content?.contains(endContainer) || !root.contains(content)) return;

  const mounts = contentMounts(root, content);
  if (!mounts.length) return;

  const original = view.state.doc;
  for (const { parent } of mounts) observer?.observe(parent, { childList: true });
  return () => {
    if (view.isDestroyed || view.state.doc !== original || root.contains(startContainer)) return;
    const lost = mounts.find(({ parent, child }) => root.contains(parent) && !child.parentNode &&
      child.contains(startContainer) && child.contains(endContainer));
    if (!lost) return;
    const { parent, child, before, after } = lost;
    const br = before ? before.nextSibling : parent.firstChild;
    if (br?.nodeName !== "BR" || br.parentNode !== parent || br.nextSibling !== after) return;

    // Replay just the browser's deletion, in the original text. The normal
    // DOM observer records it with the rest of this composition.
    const selection = root.ownerDocument.getSelection();
    if (!selection) return;
    const range = root.ownerDocument.createRange();
    range.setStart(startContainer, startOffset);
    range.setEnd(endContainer, endOffset);
    observer?.disconnect();
    br.replaceWith(child);
    range.deleteContents();
    selection.removeAllRanges();
    selection.addRange(range);
  };
}
