"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether this is an Apple platform — the one fact that decides how a chord is
 * spelled (`⌘K` versus `Ctrl+K`).
 *
 * SSR and the matching hydration pass always use Ctrl. Later client-side
 * mounts can read the platform immediately, with no corrective render.
 *
 * Exported separately from the hook so the rule itself is testable in the node
 * environment, where there is no `navigator`.
 */

/** iPadOS 13+ reports itself as `Macintosh`, so the tablet case rides along. */
export const APPLE_USER_AGENT = /mac|iphone|ipad|ipod/i;

/** Pure form of {@link useIsMac}, for tests and non-React callers. */
export function isApplePlatform(userAgent: string | null | undefined): boolean {
  return typeof userAgent === "string" && APPLE_USER_AGENT.test(userAgent);
}

// The platform cannot change within a document.
const subscribe = () => () => {};
const serverPlatform = () => false;
const clientPlatform = () =>
  typeof navigator !== "undefined" && isApplePlatform(navigator.userAgent);

/** True on Apple platforms, false everywhere else and during SSR. */
export function useIsMac(): boolean {
  return useSyncExternalStore(subscribe, clientPlatform, serverPlatform);
}

/** Spells shortcuts embedded in help prose and small action labels. */
export function shortcutText(text: string, apple: boolean) {
  if (apple) return text;
  return text
    .replace(/↩\uFE0E?/g, "⏎")
    .replace(/(?:⇧\s*⌘|⌘\s*⇧)\s*([A-Z⏎])/g, "Ctrl+Shift+$1")
    .replace(/⌘\s*\+?\s*([A-Z⏎回])/g, "Ctrl+$1")
    .replaceAll("⌘", "Ctrl")
    .replaceAll("⏎", "Enter");
}
