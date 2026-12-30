import { revealPostAt } from "@/components/x-post/folding";
import { EASE } from "@/lib/design-tokens";
import { scrollBehavior } from "@/lib/toc";

export const headingJumpEvent = "latent:heading-jump";

const lastJump = new WeakMap<Element, Animation>();

/** A short chapter can be visible together with the last one. Keep the
 * chosen entry active even when there isn't enough space to scroll it up. */
export function jumpToHeading(node: HTMLElement) {
  if (!node.isConnected) return;
  revealPostAt(node);
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
  const scroller = node.closest<HTMLElement>(".workspace-main, main");
  const owner = node.closest(".ProseMirror") ?? node;
  const behavior = scrollBehavior(reduced);
  const rect = node.getBoundingClientRect();
  if (scroller && !node.closest(".db-peek, .document-database")) {
    const view = scroller.getBoundingClientRect();
    const offset = scroller.querySelector<HTMLElement>(".document-bar")?.offsetHeight ?? 44;
    const top = rect.top - view.top - offset - 16;
    const scroll = top < 0 || rect.bottom > view.bottom - 16;
    node.dispatchEvent(new CustomEvent(headingJumpEvent, {
      bubbles: true, detail: scroll ? offset + 16 : null,
    }));
    if (scroll)
      scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + top), behavior });
  } else {
    node.scrollIntoView({ block: "nearest", behavior });
  }

  lastJump.get(owner)?.cancel();
  if (reduced || !node.animate) return;
  const flash = node.animate(
    [
      { backgroundColor: "var(--selection)", offset: 0 },
      { backgroundColor: "var(--selection)", offset: 0.4 },
      { backgroundColor: getComputedStyle(node).backgroundColor },
    ],
    { duration: 1450, easing: EASE.inOut },
  );
  lastJump.set(owner, flash);
  const clear = () => {
    if (lastJump.get(owner) === flash) lastJump.delete(owner);
  };
  flash.onfinish = clear;
  flash.oncancel = clear;
}


// A smooth scroll targets the old geometry. Let the browser finish the
// animation, then align once against the actual heading after typesetting.
// Any new user input cancels the correction, including an interrupted jump.
export function trackHeadingJump(body: HTMLElement, root: Element) {
  let pending: AbortController | undefined;
  function start(event: Event) {
    pending?.abort();
    const node = event.target as HTMLElement;
    const offset = (event as CustomEvent).detail;
    if (typeof offset !== "number") return;
    const abort = new AbortController();
    pending = abort;
    const { signal } = abort;
    let timer: ReturnType<typeof setTimeout>;
    function cancel() { abort.abort(); }
    function settle() {
      if (signal.aborted) return;
      cancel();
      if (!body.contains(node)) return;
      const change = node.getBoundingClientRect().top - root.getBoundingClientRect().top - offset;
      if (Math.abs(change) >= 1) root.scrollTop += change;
    }
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(settle, 180);
    }
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      pending = undefined;
    }, { once: true });
    for (const name of ["pointerdown", "wheel", "touchstart", "keydown"])
      root.addEventListener(name, cancel, { passive: true, signal });
    root.addEventListener("scrollend", settle, { signal });
    // Fallback for WebKit versions without scrollend and clamped targets.
    root.addEventListener("scroll", schedule, { passive: true, signal });
    schedule();
  }
  body.addEventListener(headingJumpEvent, start);
  return {
    get active() { return !!pending; },
    stop() {
      body.removeEventListener(headingJumpEvent, start);
      pending?.abort();
    },
  };
}
