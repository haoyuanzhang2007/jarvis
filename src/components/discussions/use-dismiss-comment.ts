import { useRef, useLayoutEffect, type RefObject } from "react";

/** The same focus and dismissal rules apply in the margin and over a narrow
 * document. A menu, a mention chooser or an IME gets first use of Escape. */
export function useDismissComment(
  popup: RefObject<HTMLElement | null>,
  dismiss: (restoreFocus: boolean) => void,
) {
  const latest = useRef(dismiss);
  useLayoutEffect(() => {
    latest.current = dismiss;
  });
  useLayoutEffect(() => {
    const panel = popup.current;
    if (!panel) return;
    function outside(event: PointerEvent) {
      if (
        !(event.target instanceof Element) ||
        panel?.contains(event.target) ||
        event.target.closest(
          "[data-radix-popper-content-wrapper],[data-comment-trigger],.media-shade",
        )
      )
        return;
      const dialog = event.target.closest("[role=dialog]");
      if (
        dialog &&
        !dialog.contains(panel) &&
        !dialog.contains(document.querySelector(".db-peek"))
      )
        return;
      latest.current(false);
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.isComposing ||
        event.defaultPrevented ||
        !(event.target instanceof Element) ||
        !panel?.contains(event.target) ||
        // A portaled preview owns Escape, including the frame between
        // opening the dialog and moving focus to its first control.
        document.querySelector(".pdf-modal, .media-viewer, .media-shade") ||
        panel.querySelector(
          "[data-mentions=true],[data-edit=true],[aria-haspopup][aria-expanded=true]",
        ) ||
        event.target.closest("[data-radix-popper-content-wrapper]")
      )
        return;
      // A new thread opened *inside* a property card has its own Cancel
      // action. Give it the first Escape, just like an edit or mention menu.
      if (
        event.target.closest(
          '.disc-property .disc-compose[data-reply="false"]',
        ) &&
        panel.querySelector(".disc-thread")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      latest.current(true);
    }
    document.addEventListener("pointerdown", outside, true);
    // Keyboard focus on the original calendar card may have opened a
    // tooltip. Its fading Radix layer must not swallow the new dialog's Esc.
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, [popup]);
  return latest;
}

/** On small windows the reply can be longer than the available margin.
 * Follow new replies while the reader is at the end. Keep a reader who has
 * scrolled up where they are, even when a live agent is still writing. */
export function useReplyScroll(
  popup: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  useLayoutEffect(() => {
    const viewport = popup.current;
    const content = viewport?.querySelector<HTMLElement>(".disc-card");
    if (!enabled || !viewport || !content) return;
    // Reading an existing discussion starts at the quote. The margin can
    // shrink during initial layout and lazy-loading older messages. Only
    // follow a genuinely new reply, or a deliberate scroll to the bottom.
    const countMessages = () =>
      content.querySelectorAll("[data-disc-message]").length;
    let messages = countMessages();
    let follow = false;
    let endVisible = true;
    const update = () => {
      const bottom = viewport.scrollHeight - viewport.clientHeight;
      const count = countMessages();
      if (count > messages && endVisible) follow = true;
      messages = count;
      viewport.toggleAttribute("data-scrollable", bottom > 1);
      if (follow && bottom > 0 && !content.hasAttribute("data-stack"))
        viewport.scrollTop = bottom;
      endVisible = bottom - viewport.scrollTop < 18;
    };
    const moved = () => {
      endVisible =
        viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 18;
      follow = endVisible;
    };
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    observer.observe(content);
    viewport.addEventListener("scroll", moved, { passive: true });
    update();
    return () => {
      viewport.removeEventListener("scroll", moved);
      observer.disconnect();
      viewport.removeAttribute("data-scrollable");
    };
  }, [popup, enabled]);
}
