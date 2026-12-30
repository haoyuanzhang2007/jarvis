/** A hard reload can leave the old WebView running timers between
 * beforeunload and pagehide. A cancelled navigation, or a page restored
 * from the back/forward cache, still needs its background work. */
export function watchPageDeparture(pause: () => void, restore: () => void) {
  let leaving = false;
  let hidden = false;
  function detach() {
    window.removeEventListener("pageshow", resume);
    window.removeEventListener("focus", resume);
    window.removeEventListener("pointerdown", resume, true);
    window.removeEventListener("keydown", resume, true);
  }
  function resume(event: Event) {
    if (!leaving || (hidden && event.type !== "pageshow")) return;
    leaving = false;
    hidden = false;
    detach();
    restore();
  }
  function suspend(event: Event) {
    if (event.type === "pagehide") hidden = true;
    if (leaving) return;
    leaving = true;
    window.addEventListener("pageshow", resume);
    // A dismissed navigation prompt may leave the current page in place
    // without sending pageshow. Resume on the next actual interaction.
    window.addEventListener("focus", resume);
    window.addEventListener("pointerdown", resume, true);
    window.addEventListener("keydown", resume, true);
    pause();
  }
  window.addEventListener("beforeunload", suspend);
  window.addEventListener("pagehide", suspend);
  return () => {
    window.removeEventListener("beforeunload", suspend);
    window.removeEventListener("pagehide", suspend);
    detach();
  };
}

// A lazy component can mount *after* beforeunload. Keep a document-level
// observer at the root so those components don't miss the earlier event.
let deferred: Set<() => void> | undefined;

export function isPageDeparting() {
  return deferred !== undefined;
}

export function observePageDeparture() {
  const stop = watchPageDeparture(
    () => { deferred = new Set(); },
    () => {
      const tasks = deferred;
      deferred = undefined;
      tasks?.forEach(run => run());
    },
  );
  return () => {
    stop();
    deferred = undefined;
  };
}

/** Only for optional reads and diagnostics. Saves must still run on exit. */
export function whenPageActive(run: () => void) {
  const tasks = deferred;
  if (!tasks) {
    run();
    return;
  }
  tasks.add(run);
  return () => { tasks.delete(run); };
}
