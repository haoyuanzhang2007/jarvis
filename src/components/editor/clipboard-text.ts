import type { EditorView } from "@tiptap/pm/view";
import { armTextPaste, takeTextPasteMode } from "./plain-paste-intent";

const replaying = new WeakSet<ClipboardEvent>();

/**
 * WebKit may lose access to the pasteboard between format lookups. Tiptap's
 * paste rules each ask for HTML before ProseMirror asks for text. For a
 * text-only paste, take one synchronous snapshot before any of those reads.
 * Keep the existing parsers, selections and history, including paste rules.
 */
export function pasteClipboardText(
  view: EditorView, event: ClipboardEvent, unreadable: () => void,
) {
  if (!view.editable || view.composing || event.defaultPrevented ||
      !event.cancelable || replaying.has(event)) return false;
  const data = event.clipboardData;
  if (data?.types?.length !== 1 || data.types[0] !== "text/plain") return false;

  let paste: ClipboardEvent;
  try {
    paste = new ClipboardEvent("paste", { cancelable: true, clipboardData: new DataTransfer() });
  } catch {
    return false;
  }
  const snapshot = paste.clipboardData;
  if (!snapshot) return false;

  // A system read can outlast the menu intent. Consume it now, not after
  // getData returns. Never refocus or read an unrelated clipboard later.
  const mode = takeTextPasteMode(view.dom);
  event.preventDefault();
  let readable = false;
  try {
    const text = data.getData("text/plain");
    if (text) snapshot.setData("text/plain", text);
    readable = !!text && snapshot.getData("text/plain") === text;
  } catch {
    // WebKit can also throw if the source goes away during the read.
  }
  if (!readable) {
    unreadable();
    return true;
  }

  if (mode) armTextPaste(view.dom, mode);
  replaying.add(paste);
  try {
    // Dispatch inside this view only. The original event still bubbles once.
    view.dispatchEvent(paste);
  } finally {
    replaying.delete(paste);
    if (mode) takeTextPasteMode(view.dom);
    // Some paste rules retain the last event until the next paste.
    snapshot.clearData();
  }
  return true;
}
