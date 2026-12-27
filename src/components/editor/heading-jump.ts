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
    node.dispatchEvent(new CustomEvent(headingJumpEvent, { bubbles: true }));
    if (top < 0 || rect.bottom > view.bottom - 16)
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
