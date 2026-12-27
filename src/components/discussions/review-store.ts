import type { Editor } from "@tiptap/core";
import type { Suggestion } from "@/lib/suggestions";

export type Review = { editor: Editor; pending: readonly Suggestion[] };

// One instance per DiscussionDocument. A page in a peek must never borrow
// the active window's editor or send review commands to the underlying page.
export function createReviewStore() {
  const listeners = new Set<() => void>();
  let current: Review | null = null;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const publish = (editor: Editor, pending: readonly Suggestion[]) => {
    if (current?.editor === editor && current.pending === pending) return;
    if (!pending.length && current?.editor !== editor) return;
    current = pending.length ? { editor, pending } : null;
    listeners.forEach(listener => listener());
  };
  return { subscribe, publish, read: () => current };
}
