// WKWebView can coalesce all movement into the release, including when
// finishing input in a focused text block. Both gestures must use the same
// threshold on the final coordinates as on an intermediate move.
export type DragPoint = Pick<PointerEvent, "clientX" | "clientY" | "pointerId" | "altKey">;

export function crossedDragThreshold(start: DragPoint, end: DragPoint) {
  return Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) >= 4;
}

// When the macOS input context delays a press, even the release can arrive
// first. Only pair an unmatched primary mouse release with a press whose
// original timestamp is no later. Do not retain DOM events, or turn a
// previous click, a pen/touch, or a held button into a completed gesture.
export function onBlockPress(host: HTMLElement, start: (e: PointerEvent, early?: DragPoint) => void) {
  let pressed = false;
  let release: (DragPoint & { timeStamp: number }) | undefined;
  const up = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || !e.isPrimary || e.button !== 0) return;
    const { clientX, clientY, pointerId, altKey, timeStamp } = e;
    release = !pressed && !e.buttons ? { clientX, clientY, pointerId, altKey, timeStamp } : undefined;
    pressed = false;
  };
  const down = (e: PointerEvent) => {
    const last = release;
    release = undefined;
    if (e.pointerType === "mouse" && e.isPrimary && e.button === 0) {
      if (last && !e.buttons && last.pointerId === e.pointerId && last.timeStamp >= e.timeStamp)
        return start(e, last);
      pressed = true;
    }
    start(e);
  };
  const reset = () => {
    pressed = false;
    release = undefined;
  };
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  host.addEventListener("pointerdown", down, options);
  host.addEventListener("pointerup", up, options);
  host.addEventListener("pointercancel", reset, options);
  host.ownerDocument?.defaultView?.addEventListener("blur", reset, { signal: listeners.signal });
  return () => listeners.abort();
}
