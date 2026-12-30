"use client";

import { useSyncExternalStore, type ComponentType } from "react";
import { watchPageDeparture } from "@/lib/page-departure";

function interruptedDownload(error: unknown) {
  return error instanceof Error && (error.name === "ChunkLoadError" ||
    /failed to load chunk|loading (?:css )?chunk .* failed|failed to fetch dynamically imported module|importing a module script failed/i.test(error.message));
}

// A hard reload can cancel an editor control's chunk while the old React
// tree is still mounted. Loading failed on that outgoing document only.
// If the user stays or returns, let the same subscribers share one retry.
async function loadClient<T>(load: () => Promise<T>) {
  if (typeof window === "undefined") return load();
  let restored: Promise<void> | undefined;
  let resume: (() => void) | undefined;
  const dispose = watchPageDeparture(() => {
    restored = new Promise<void>(resolve => { resume = resolve; });
  }, () => resume?.());
  try {
    return await load();
  } catch (error) {
    if (!restored || !interruptedDownload(error)) throw error;
    await restored;
    return load();
  } finally {
    dispose();
  }
}

/**
 * Optional desktop surfaces. Keep the chunk off the server and out of the
 * initial client bundle. A navigation should not start a second Suspense
 * fallback timer just to remount a tool whose code is already in memory.
 * Only the component module is shared. Props, UI state and user data are not.
 */
export function lazyClient<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  Placeholder?: ComponentType,
  DownloadFailure?: ComponentType,
) {
  type Result = { Component: ComponentType<Props> } | { error: unknown } | null;
  let result: Result = null;
  let pending: Promise<boolean> | undefined;
  const listeners = new Set<() => void>();
  const snapshot = () => result;
  const server = () => null;
  function publish(value: Result) {
    pending = undefined;
    result = value;
    for (const notify of listeners) notify();
    return !!value && "Component" in value;
  }
  function preload() {
    if (result && "Component" in result) return Promise.resolve(true);
    // An unsuccessful hover preload should be retried on actual use.
    pending ??= Promise.resolve()
      .then(() => loadClient(load))
      .then(
        (Component) => publish({ Component }),
        (error) => publish(listeners.size ? { error } : null),
      );
    return pending;
  }
  function subscribe(notify: () => void) {
    listeners.add(notify);
    if (!result) void preload();
    return () => {
      listeners.delete(notify);
      // The nearest error boundary owns retries. A fresh mount may try again.
      if (!listeners.size && result && "error" in result) result = null;
    };
  }

  function LazyClient(props: Props) {
    const loaded = useSyncExternalStore(subscribe, snapshot, server);
    if (!loaded) return Placeholder ? <Placeholder /> : null;
    if ("error" in loaded) {
      if (DownloadFailure && interruptedDownload(loaded.error)) return <DownloadFailure />;
      throw loaded.error;
    }
    const { Component } = loaded;
    return <Component {...props} />;
  }
  LazyClient.preload = preload;
  return LazyClient;
}
