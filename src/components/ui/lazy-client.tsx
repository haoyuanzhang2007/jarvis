"use client";

import { useSyncExternalStore, type ComponentType } from "react";

/**
 * Optional desktop surfaces. Keep the chunk off the server and out of the
 * initial client bundle. A navigation should not start a second Suspense
 * fallback timer just to remount a tool whose code is already in memory.
 * Only the component module is shared. Props, UI state and user data are not.
 */
export function lazyClient<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  Placeholder?: ComponentType,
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
      .then(load)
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
    if ("error" in loaded) throw loaded.error;
    const { Component } = loaded;
    return <Component {...props} />;
  }
  LazyClient.preload = preload;
  return LazyClient;
}
