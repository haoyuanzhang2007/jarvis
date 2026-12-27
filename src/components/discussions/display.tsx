"use client";

import {
  createContext,
  useCallback,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { commentDisplay, preferenceKey } from "@/lib/discussions";
import { desktopLabel } from "@/lib/desktop-locale";
import { Switch } from "@/components/ui/switch";

// A row opened in a peek and the same row opened as a full page use the
// database's record layout. The database page itself has separate comments.
const RecordLayout = createContext<string | null>(null);
export function RecordDiscussionLayout({
  databaseId,
  children,
}: {
  databaseId: string | null;
  children: ReactNode;
}) {
  return (
    <RecordLayout.Provider value={databaseId}>{children}</RecordLayout.Provider>
  );
}

const fallback = new Map<string, string>();
function usePreference(key: string, legacy?: string) {
  const subscribe = useCallback(
    (render: () => void) => {
      const stored = (event: StorageEvent) => {
        if (!event.key || event.key === key || event.key === legacy) render();
      };
      window.addEventListener(key, render);
      window.addEventListener("storage", stored);
      return () => {
        window.removeEventListener(key, render);
        window.removeEventListener("storage", stored);
      };
    },
    [key, legacy],
  );
  const value = useSyncExternalStore(
    subscribe,
    () => {
      const read = (item: string) => {
        if (fallback.has(item)) return fallback.get(item) ?? null;
        try {
          return localStorage.getItem(item);
        } catch {
          return null;
        }
      };
      return read(key) ?? (legacy ? read(legacy) : null);
    },
    () => null,
  );
  function select(mode: string) {
    try {
      localStorage.setItem(key, mode);
      fallback.delete(key);
    } catch {
      fallback.set(key, mode);
    }
    window.dispatchEvent(new Event(key));
  }
  return [value, select] as const;
}
export function useCommentNotifications(pageId: string) {
  const [level, select] = usePreference("latent:page-notify:" + pageId);
  return [
    level === "none" || level === "mentions" ? level : "all",
    (mode: "all" | "mentions" | "none") => select(mode),
  ] as const;
}
export function usePageOutlineDisplay(pageId: string) {
  const record = useContext(RecordLayout);
  const [mode, select] = usePreference(
    "latent:page-outline:" + (record ? "rows:" + record : pageId),
  );
  return [
    mode !== "off",
    (enabled: boolean) => select(enabled ? "on" : "off"),
  ] as const;
}
export function useInlineMode(pageId: string) {
  const parent = useContext(RecordLayout);
  const [mode, select] = usePreference(
    parent ? "latent:row-comments:" + parent : preferenceKey(pageId),
    parent && pageId ? preferenceKey(pageId) : undefined,
  );
  return [commentDisplay(mode), select] as const;
}
export function usePageDiscussionDisplay(pageId: string) {
  const parent = useContext(RecordLayout);
  const [mode, select] = usePreference(
    "latent:page-discussions:" + (parent ? "rows:" + parent : pageId),
  );
  return [
    mode !== "off",
    (enabled: boolean) => select(enabled ? "on" : "off"),
  ] as const;
}
export function CommentMode({
  pageId,
  locale,
}: {
  pageId: string;
  locale: string;
}) {
  const [current, select] = useInlineMode(pageId);
  const [expanded, toggle] = usePageDiscussionDisplay(pageId);
  const record = useContext(RecordLayout);
  const zh = locale.startsWith("zh");
  const label = zh ? "页面讨论" : "Page discussions";
  return (
    <div className="disc-display" data-rows={!!record || undefined}>
      {record && (
        <div className="disc-layout-hint">
          {zh
            ? "应用于此数据库中的所有记录"
            : "Applies to all pages in this database"}
        </div>
      )}
      <div className="inline-comment-setting">
        <span>{label}</span>
        <Switch
          aria-label={label}
          size="sm"
          checked={expanded}
          onCheckedChange={toggle}
        />
      </div>
      <div className="inline-comment-setting">
        <span>{desktopLabel(locale, "Inline comments")}</span>
        <div role="group" aria-label={desktopLabel(locale, "Inline comments")}>
          {(["default", "minimal"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className="focus-ring"
              aria-pressed={mode === current}
              onClick={() => select(mode)}
            >
              {desktopLabel(locale, mode === "default" ? "Default" : "Minimal")}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
