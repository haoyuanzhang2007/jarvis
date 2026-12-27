import { push, type Command, type UndoStack } from "./undo-redo";

/** For an optimistic preview whose authoritative value lives on the server. */
export type PendingEdit = {
  label: string;
  saved: Promise<boolean>;
  undo: () => Promise<unknown>;
  redo: () => Promise<unknown>;
};

/**
 * Reserve the edit's position at drop time, before the first round trip.
 * Replays wait for that write and are inert when it failed. Only effect-only
 * commands can be discarded this way, since they never mutate stack.state.
 */
export function reserveEdit<S>(before: UndoStack<S>, edit: PendingEdit) {
  const saved = edit.saved.catch(() => false);
  const command: Command<S> = {
    id: crypto.randomUUID(),
    label: edit.label,
    at: Date.now(),
    apply: state => state,
    invert: state => state,
    onUndo: async () => { if (await saved) await edit.undo(); },
    onRedo: async () => { if (await saved) await edit.redo(); },
  };
  const stack = push(before, command);
  function discard(current: UndoStack<S>): UndoStack<S> {
    const index = current.entries.findIndex(entry => entry.command === command);
    if (index < 0) return current;
    // A failed edit on its own must not evict the oldest entry or erase redo.
    if (
      current === stack ||
      (index === stack.entries.length - 1 &&
        current.entries.length === stack.entries.length &&
        current.entries.slice(0, index).every((entry, i) => entry === stack.entries[i]))
    ) return before;
    // Other edits or history navigation happened during the write.
    return { ...current, entries: current.entries.filter(entry => entry.command !== command) };
  }
  return { stack, saved, discard };
}
