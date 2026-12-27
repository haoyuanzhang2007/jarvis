"use client";

import { useSyncExternalStore } from "react";
import { formatRelativeTime } from "@/lib/i18n-format";

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
function tick() {
  if (!document.hidden) for (const update of listeners) update();
}
function subscribe(update: () => void) {
  listeners.add(update);
  if (listeners.size === 1) {
    timer = setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
  }
  return () => {
    listeners.delete(update);
    if (!listeners.size) {
      clearInterval(timer);
      timer = undefined;
      document.removeEventListener("visibilitychange", tick);
    }
  };
}

/** Share one timer across the panel, page and margin. Only labels that
 * actually changed should render. No per-second motion on new discussions. */
export function DiscussionTime({
  at,
  locale,
  compact = false,
}: {
  at: string;
  locale: string;
  compact?: boolean;
}) {
  const timestamp = Date.parse(at);
  const label = useSyncExternalStore(
    subscribe,
    () => {
      const now = Date.now();
      const diff = now - timestamp;
      if (diff >= -60_000 && diff < 60_000) {
        if (locale.startsWith("zh")) return "刚刚";
        if (locale.startsWith("en")) return "Just now";
      }
      const formatted = formatRelativeTime(at, {
        locale,
        base: now,
        style: compact ? "compact" : "long",
      });
      return compact && locale.startsWith("en") && diff >= 0
        ? formatted.replace(/ ago$/, "")
        : formatted;
    },
    () => null,
  );
  return (
    <time
      dateTime={at}
      title={label === null ? at : new Date(at).toLocaleString(locale)}
    >
      {label ?? at.slice(0, 10)}
    </time>
  );
}
