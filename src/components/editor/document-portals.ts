import type { createContentComponent } from "@tiptap/react";
import { createPortal } from "react-dom";

type PortalStore = ReturnType<typeof createContentComponent>;

/**
 * Tiptap renders each React node into its own keyed portal. A document with
 * hundreds of formulas registers them in one burst and drops them together
 * on close. Copy the registry only when a reader has observed this version,
 * preserving useSyncExternalStore's immutable snapshots and synchronous reads.
 */
export function documentPortals(): PortalStore {
  let portals: ReturnType<PortalStore["getSnapshot"]> = Object.create(null);
  let published = false;
  let queued = false;
  const subscribers = new Set<() => void>();

  function snapshot() {
    published = true;
    return portals;
  }

  function writable() {
    if (published) {
      portals = Object.assign(Object.create(null), portals);
      published = false;
    }
    if (!queued && subscribers.size) {
      queued = true;
      queueMicrotask(() => {
        queued = false;
        for (const notify of subscribers) notify();
      });
    }
    return portals;
  }

  return {
    subscribe(notify) {
      subscribers.add(notify);
      return () => { subscribers.delete(notify); };
    },
    getSnapshot: snapshot,
    getServerSnapshot: snapshot,
    setRenderer(id, renderer) {
      const portal = createPortal(renderer.reactElement, renderer.element, id);
      writable()[id] = portal;
    },
    removeRenderer(id) {
      if (Object.hasOwn(portals, id)) delete writable()[id];
    },
  };
}
