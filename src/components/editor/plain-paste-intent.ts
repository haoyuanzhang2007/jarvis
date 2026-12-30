// The Mac Edit menu can trigger paste without a DOM keydown. Remember only
// the intent for this focused editor, never clipboard data or a document.
export type TextPasteMode = "plain" | "match";
const pending = new WeakMap<Element, { until: number; mode: TextPasteMode }>();

export function armTextPaste(element: Element | null, mode: TextPasteMode) {
  if (element) pending.set(element, { until: performance.now() + 850, mode });
}

export function pasteShortcut(
  element: Element,
  event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "isComposing" | "defaultPrevented">,
) {
  if (!(event.metaKey || event.ctrlKey) || (event.key.toLowerCase() !== "v" && event.code !== "KeyV")) return;
  if (event.shiftKey && !event.isComposing && !event.defaultPrevented && (!event.altKey || event.metaKey))
    armTextPaste(element, event.altKey ? "match" : "plain");
  else pending.delete(element);
}

export function takeTextPasteMode(element: Element) {
  const request = pending.get(element);
  pending.delete(element);
  return request && performance.now() < request.until ? request.mode : undefined;
}
