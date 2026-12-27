import { flushSync } from "react-dom";

export const revealPostEvent = "jarvis:reveal-x-post";

/** Use the rendered body, including real line breaks, fonts and media.
 * Measure the unclipped body so folding cannot change the decision. */
export function shouldFoldPost(height: number, viewport: number) {
  return height > Math.max(640, Math.min(960, viewport * 0.9));
}

export function clippedPost(target: Element) {
  const box = target.closest<HTMLElement>('[data-x-fold="closed"]');
  if (!box || box.closest("[data-find-open]")) return null;
  return target.getBoundingClientRect().top >=
    box.getBoundingClientRect().bottom - 40
    ? box
    : null;
}

/** Navigation consumers need the final layout before computing scroll
 * offsets. Revealing a result does not overwrite the reading preference. */
export function revealPostAt(target: Element) {
  const box = clippedPost(target);
  if (!box) return false;
  flushSync(() => {
    box.dispatchEvent(new Event(revealPostEvent));
  });
  return true;
}
