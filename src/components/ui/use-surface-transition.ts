"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

/** Wait for the surface, ignoring child animations such as loading indicators.
 * A reversal or unmount invalidates the previous completion callback. */
export function useSurfaceTransition(
  target: RefObject<HTMLElement | null>,
  phase: string | null,
  complete: () => void,
) {
  const callback = useRef(complete);
  useLayoutEffect(() => { callback.current = complete; }, [complete]);
  useLayoutEffect(() => {
    if (!phase) return;
    const element = target.current;
    if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      callback.current();
      return;
    }

    // Reading getAnimations directly in a layout effect forces a synchronous
    // reflow of the whole editor. Let the browser commit the new style first.
    let live = true;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const animations = element.getAnimations?.() ?? [];
        void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
          if (live) callback.current();
        });
      });
    });
    return () => {
      live = false;
      cancelAnimationFrame(frame);
    };
  }, [target, phase]);
}
