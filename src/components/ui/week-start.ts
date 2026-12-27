"use client";

import { useSyncExternalStore } from "react";

const KEY = "latent:week-start";
const EVENT = "latent:week-start-change";

function subscribe(refresh: () => void) {
  const storage = (event: StorageEvent) => { if (event.key === KEY || event.key === null) refresh(); };
  window.addEventListener(EVENT, refresh);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(EVENT, refresh);
    window.removeEventListener("storage", storage);
  };
}
function read() {
  try {
    const value = localStorage.getItem(KEY);
    return value === "1" ? 1 : value === "0" ? 0 : null;
  } catch { return null; }
}

export function useWeekStart(fallback: number) {
  return useSyncExternalStore(subscribe, read, () => null) ?? fallback;
}

export function chooseWeekStart(monday: boolean) {
  try {
    localStorage.setItem(KEY, monday ? "1" : "0");
    window.dispatchEvent(new Event(EVENT));
    return true;
  } catch { return false; }
}
