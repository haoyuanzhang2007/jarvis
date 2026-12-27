"use client";

import { EASE } from "./design-tokens";
import { useLayoutEffect, useRef } from "react";

/**
 * Layout shifts — animating things that *move* rather than things that change state.
 *
 * A state transition (hover, open, press) is one element changing its own styles, and
 * CSS handles it. A layout shift is different: reordering blocks, inserting a row,
 * deleting a row, expanding a group — the element that moves is not the element that
 * changed, so there is nothing to put a `transition:` on. Left alone, items jump.
 *
 * This is the standard fix: measure every marked child *before* the DOM updates,
 * measure again after, and for anything that moved apply a `transform` back to where it
 * was and release it on the next frame so it slides to its new position (FLIP).
 *
 * Three rules from the motion spec are enforced here rather than left to callers:
 *
 *  · **never while typing.** The hook only runs when its `deps` change, so callers pass
 *    the *structure* (the ordered ids), not the content. A keystroke changes content,
 *    not ids, so no shift animation can run under a caret.
 *  · **never during a drag.** A drag gives the pointer 1:1 control; an item sliding out
 *    from under the cursor fights it. Drag surfaces set `data-dragging="1"` on
 *    `document.body` (the same flag the `u-no-transition` convention uses).
 *  · **never against the OS.** `prefers-reduced-motion: reduce` disables the animation
 *    entirely — items simply appear in place, which is the correct reduced experience.
 *
 * Positions are measured as *layout* offsets (`offsetTop`/`offsetLeft`), not as
 * `getBoundingClientRect()`, because a rect includes the transform this hook itself
 * applies — measuring a mid-flight element would feed its animation back in as the
 * baseline. Layout offsets are transform-independent, which also makes it safe to
 * re-baseline while an animation is still running.
 *
 * A `ResizeObserver` re-baselines silently whenever the container's children change
 * size. Without it the baseline would only refresh on a structural change, so typing a
 * paragraph taller and *then* reordering a block would animate from a stale snapshot —
 * a glitch, not a jump, but a glitch. The observer never animates: it only records.
 */

/** Settle time for a displaced element: the panel tier (`--dur-2`). */
export const LAYOUT_SHIFT_DURATION_MS = 180;

/** Attribute a child must carry for the hook to track it. Value must be stable per item. */
export const FLIP_ID_ATTRIBUTE = "data-flip-id";

/** Movement below this is rounding, not a shift worth animating. */
export const LAYOUT_SHIFT_MIN_PX = 2;

export type FlipPoint = { x: number; y: number };

/** How far to offset an element so it starts where it used to be. */
export type FlipDelta = { dx: number; dy: number };

/**
 * How far an element moved, or `null` when it should not be animated.
 *
 * Pure, so the arithmetic is pinned by tests instead of by watching the screen.
 */
export function flipDelta(before: FlipPoint | undefined, after: FlipPoint): FlipDelta | null {
  if (!before) return null;
  const dx = before.x - after.x;
  const dy = before.y - after.y;
  if (Math.abs(dx) < LAYOUT_SHIFT_MIN_PX && Math.abs(dy) < LAYOUT_SHIFT_MIN_PX) return null;
  return { dx, dy };
}

/**
 * Play the shift when either endpoint is on screen. A small gutter covers
 * in-flight movement and scrolling. Inserting at the top of a long document
 * can otherwise give every paragraph its own animation and stacking context.
 * Rectangles are only used for culling, never to calculate the next offset.
 */
export function nearViewport(
  box: Pick<DOMRectReadOnly, "top" | "bottom" | "left" | "right">,
  viewport: Pick<Window, "innerWidth" | "innerHeight">,
  delta?: FlipDelta,
): boolean {
  const gutter = 96;
  const visible = (dx: number, dy: number) =>
    box.bottom + dy >= -gutter && box.top + dy <= viewport.innerHeight + gutter &&
    box.right + dx >= -gutter && box.left + dx <= viewport.innerWidth + gutter;
  return visible(0, 0) || (!!delta && visible(delta.dx, delta.dy));
}

/** Whether a layout shift may animate at all. */
export function shouldAnimateLayout(options: { reducedMotion: boolean; dragging: boolean }): boolean {
  return !options.reducedMotion && !options.dragging;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isDragging(): boolean {
  if (typeof document === "undefined") return false;
  return document.body?.dataset?.dragging === "1";
}

/**
 * Animate the children of `containerRef` that move when `deps` change.
 *
 * Children must carry `data-flip-id` with a value that is stable for the item (a block
 * id, a row id) so the hook can tell "moved" from "replaced".
 */
export function useFlipList(
  containerRef: React.RefObject<HTMLElement | null>,
  deps: readonly unknown[],
): void {
  const positions = useRef(new Map<string, FlipPoint>());
  const previous = useRef<HTMLElement | null>(null);
  const active = useRef(new WeakMap<HTMLElement, Animation>());

  useLayoutEffect(() => {
    const container = containerRef.current;
    const fresh = container !== previous.current;
    previous.current = container;
    if (fresh) positions.current.clear();
    if (!container) return;

    const children = () => container.querySelectorAll<HTMLElement>(`[${FLIP_ID_ATTRIBUTE}]`);
    const record = (animate: boolean) => {
      const after = new Map<string, FlipPoint>();
      const moves: { child: HTMLElement; delta: FlipDelta }[] = [];
      // Complete all layout reads before changing transformations. Keep the
      // element with the delta so reordering n rows never needs n DOM scans.
      const items = children();
      const viewport = items.length > 48 ? container.ownerDocument.defaultView : null;
      for (const child of items) {
        const id = child.getAttribute(FLIP_ID_ATTRIBUTE);
        if (!id) continue;
        const point = { x: child.offsetLeft, y: child.offsetTop };
        after.set(id, point);
        if (!animate) continue;
        const delta = flipDelta(positions.current.get(id), point);
        if (delta && (!viewport || nearViewport(child.getBoundingClientRect(), viewport, delta))) {
          moves.push({ child, delta });
        }
      }
      positions.current = after;
      for (const { child, delta } of moves) {
        active.current.get(child)?.cancel();
        if (typeof child.animate !== "function") continue;
        const from = "translate(" + delta.dx + "px, " + delta.dy + "px)";
        const shift = child.animate([{ transform: from }, { transform: "none" }], {
          duration: LAYOUT_SHIFT_DURATION_MS, easing: EASE.smooth,
        });
        active.current.set(child, shift);
      }
    };

    // The first render has nothing to slide from. ResizeObserver takes its
    // initial sample after layout, avoiding a forced reflow of an entire
    // newly mounted editor. Reorders still apply their inverse before paint.
    const observe = typeof ResizeObserver !== "undefined";
    if (positions.current.size || !observe) {
      record(shouldAnimateLayout({ reducedMotion: prefersReducedMotion(), dragging: isDragging() }));
    }
    if (!observe) return;
    const observer = new ResizeObserver(() => record(false));
    observer.observe(container);
    for (const child of children()) observer.observe(child);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
