"use client";

import { useLayoutEffect, useState } from "react";

/**
 * Keep just the most recent branch while the menu fades away. Keyboard
 * handling, accessibility and hover use the live state, never this copy.
 * Reopening during the fade reuses the same surface and reverses it.
 */
export function useMenuPresence<T>(value: T | null | undefined) {
  const [last, retain] = useState<T | null>(value ?? null);
  useLayoutEffect(() => {
    if (value != null) {
      retain(value);
      return;
    }
    if (last == null) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      retain(null);
      return;
    }
    // The portal is detached immediately on navigation. Also expire it
    // if the OS skips transitionend (e.g. a window moved to the Dock).
    const timer = window.setTimeout(() => retain(null), 215);
    return () => window.clearTimeout(timer);
  }, [value, last]);
  return value ?? last;
}
