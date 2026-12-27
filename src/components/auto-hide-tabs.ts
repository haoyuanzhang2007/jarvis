"use client";
import { useEffect, useRef } from "react";
import { useTabPreferences } from "./tab-preferences";

// Only capture editing and caret movement. Shortcut modifiers, IME selection
// and accessibility navigation retain their normal browser/app behavior.
export function editsDocument(
  e: Pick<
    KeyboardEvent,
    "key" | "metaKey" | "ctrlKey" | "altKey" | "isComposing"
  >,
) {
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return false;
  return (
    e.key.length === 1 ||
    [
      "ArrowUp",
      "ArrowDown",
      "ArrowRight",
      "ArrowLeft",
      "Home",
      "End",
      "Enter",
      "Backspace",
      "Delete",
    ].includes(e.key)
  );
}

function editor(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  const field = target.closest(
    ".latent-page-title:not([readonly]):not(:disabled),.ProseMirror[contenteditable=true]",
  );
  if (!field?.closest(".document-root") || !field.closest(".workspace-stage"))
    return false;
  const widget = target.closest(
    "input,textarea,select,button,[contenteditable=false],[role=dialog]",
  );
  return !widget || field === widget || !field.contains(widget);
}

/** Keep the tab strip and page header in layout. Fading instead of resizing
 * preserves the caret and document scroll position throughout the gesture. */
export function useAutoHideTabs(pageId: string | null, suspended: boolean) {
  const { autoHide } = useTabPreferences();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = root.current;
    if (!autoHide || !pageId || suspended || !element) return;
    const pointer = (event: PointerEvent) => {
      if (event.clientY <= 100 && !event.buttons) reveal();
    };
    const reveal = () => {
      if (element.dataset.editingBars !== "hidden") return;
      element.dataset.editingBars = "visible";
      window.removeEventListener("pointermove", pointer, true);
    };
    const hide = (event: Event) => {
      if (element.dataset.editingBars === "hidden" || !editor(event.target))
        return;
      element.dataset.editingBars = "hidden";
      window.addEventListener("pointermove", pointer, true);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Tab" || event.key === "Escape") reveal();
      else if (editsDocument(event)) hide(event);
    };
    const focus = (event: Event) => {
      if (!editor(event.target)) reveal();
    };
    element.dataset.editingBars = "visible";
    element.addEventListener("keydown", key, true);
    element.addEventListener("beforeinput", hide, true);
    document.addEventListener("focusin", focus, true);
    document.addEventListener("pointerdown", focus, true);
    window.addEventListener("blur", reveal);
    return () => {
      delete element.dataset.editingBars;
      element.removeEventListener("keydown", key, true);
      element.removeEventListener("beforeinput", hide, true);
      document.removeEventListener("focusin", focus, true);
      document.removeEventListener("pointerdown", focus, true);
      window.removeEventListener("pointermove", pointer, true);
      window.removeEventListener("blur", reveal);
    };
  }, [autoHide, pageId, suspended]);
  return root;
}
