"use client";

import { useCallback, useSyncExternalStore } from "react";

const changed = "latent:device-preference";
export const HIGH_CONTRAST_KEY = "latent:high-contrast";
export const NEWLINE_KEY = "latent:enter-newline";

export function readPreference(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    window.dispatchEvent(new CustomEvent(changed, { detail: key }));
    return true;
  } catch {
    return false;
  }
}

/** Read in the browser only. Keep already-open menus, windows and editors in sync. */
export function useDevicePreference(key: string) {
  const subscribe = useCallback(
    (refresh: () => void) => {
      const storage = (event: StorageEvent) => {
        if (!event.key || event.key === key) refresh();
      };
      const sameWindow = (event: Event) => {
        if ((event as CustomEvent<string>).detail === key) refresh();
      };
      window.addEventListener("storage", storage);
      window.addEventListener(changed, sameWindow);
      return () => {
        window.removeEventListener("storage", storage);
        window.removeEventListener(changed, sameWindow);
      };
    },
    [key],
  );
  return useSyncExternalStore(
    subscribe,
    () => readPreference(key),
    () => null,
  );
}

// Earlier builds wrote "0" on mount even if the user had never made a choice.
export function contrastPreference(value: string | null) {
  return value === "1" || value === "off" ? value : "system";
}

export function sendsMessage(
  event: {
    key: string;
    shiftKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    keyCode: number;
    nativeEvent: { isComposing: boolean };
  },
  enterForNewLine: boolean,
): boolean {
  return (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.altKey &&
    !event.nativeEvent.isComposing &&
    event.keyCode !== 229 &&
    (!enterForNewLine || event.metaKey || event.ctrlKey)
  );
}

export function useFavoriteTasks(workspaceId: string, userId = "") {
  const key = `latent:tasks-favorite:${workspaceId}:${userId}`;
  const active = useDevicePreference(key) === "1";
  return [active, (next: boolean) => writePreference(key, next ? "1" : "0")] as const;
}
