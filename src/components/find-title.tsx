"use client";

import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { FindMatch } from "@/lib/find-in-page";

// A page may appear in both panes. Keep title changes scoped to the exact
// document, and only subscribe while its find bar is mounted.
export const TITLE_MATCH = "page-title";
type Title = { text: string; field: HTMLTextAreaElement };
function makeTitle() {
  let value: Title | null = null;
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    update: (next: Title | null) => {
      value = next;
      listeners.forEach((fn) => fn());
    },
  };
}
const Context = createContext<ReturnType<typeof makeTitle> | null>(null);
export function FindTitleScope({ children }: { children: ReactNode }) {
  const [store] = useState(makeTitle);
  return <Context.Provider value={store}>{children}</Context.Provider>;
}

export function usePublishFindTitle(
  field: RefObject<HTMLTextAreaElement | null>,
  text: string,
) {
  const store = useContext(Context);
  useLayoutEffect(() => {
    if (store && field.current) store.update({ field: field.current, text });
  }, [store, field, text]);
  useLayoutEffect(() => () => store?.update(null), [store]);
}
const empty = () => null;
const none = () => () => {};
export function useFindTitle(inRow: boolean) {
  const context = useContext(Context);
  const store = inRow ? null : context;
  return useSyncExternalStore(
    store?.subscribe ?? none,
    store?.read ?? empty,
    empty,
  );
}

export function titleReplacement(
  text: string,
  ranges: readonly FindMatch[],
  replacement: string,
) {
  let next = "",
    cursor = 0;
  for (const match of ranges) {
    if (match.blockId !== TITLE_MATCH) continue;
    if (
      match.start < cursor ||
      match.end > text.length ||
      match.start >= match.end
    )
      return null;
    next += text.slice(cursor, match.start) + replacement;
    cursor = match.end;
  }
  next += text.slice(cursor);
  return next.trim() && next.length <= 500 ? next : null;
}

/** A textarea cannot contain markup. Paint a mirror behind it that uses the
 * same metrics, without touching the value, focus, or text selection. */
export function TitleMatches({
  title,
  matches,
  current,
}: {
  title: Title;
  matches: readonly FindMatch[];
  current: number;
}) {
  const parent = title.field.parentElement;
  if (!parent || !matches.length) return null;
  const bits: ReactNode[] = [];
  let cursor = 0;
  matches.forEach((m, i) => {
    bits.push(
      title.text.slice(cursor, m.start),
      <mark
        key={m.start}
        className={i === current ? "find-match is-current" : "find-match"}
      >
        {title.text.slice(m.start, m.end)}
      </mark>,
    );
    cursor = m.end;
  });
  bits.push(title.text.slice(cursor));
  return createPortal(
    <span dir={title.field.dir} aria-hidden className="find-title-mirror">
      {bits}
    </span>,
    parent,
  );
}
