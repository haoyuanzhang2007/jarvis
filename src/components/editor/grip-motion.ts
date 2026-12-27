import { EASE } from "@/lib/design-tokens";

type Point = { x: number; y: number };
const travel = "editor-grip-travel";

/** Move only the ink. Clicks and drags always use the new row's hit area. */
export function followGrip(ink: Element, from: Point, to: Point) {
  const dx = from.x - to.x, dy = from.y - to.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1 || !Number.isFinite(distance) || !ink.animate) return;
  for (const animation of ink.getAnimations()) {
    if (animation.id === travel) animation.cancel();
  }
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // Never sweep an icon across a tall table or a page of skipped rows.
  const scale = Math.min(1, 32 / distance);
  ink.animate([
    { transform: `translate(${dx * scale}px, ${dy * scale}px)` },
    { transform: "translate(0, 0)" },
  ], { id: travel, duration: 110, easing: EASE.smooth });
}

/** Tiptap positions its handle asynchronously, after React's layout effects.
 * Read those inline coordinates directly, without measuring editor layout. */
export function watchRowGrip(chrome: HTMLElement) {
  const handle = chrome.parentElement;
  // The portal host exists here, but Tiptap assigns its class in the
  // parent's passive effect, after this child has mounted.
  if (!handle) return;
  let previous: Point | null = null;
  const observer = new MutationObserver(() => {
    const { top, left, visibility } = handle.style;
    if (visibility === "hidden" || handle.dataset.dragging === "true" || !top || !left) {
      previous = null;
      return;
    }
    const point = { x: parseFloat(left), y: parseFloat(top) };
    const from = previous;
    previous = point;
    if (from && (from.x !== point.x || from.y !== point.y)) {
      chrome.querySelectorAll("svg").forEach(ink => followGrip(ink, from, point));
    }
  });
  observer.observe(handle, { attributeFilter: ["style", "data-dragging"] });
  return () => observer.disconnect();
}
