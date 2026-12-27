import { describe, expect, it, vi } from "vitest";
import { createUndoStack, nextUndoCommand, nextRedoCommand, push, undo, redo } from "./undo-redo";
import { reserveEdit } from "./undo-pending";

const change = (id: string) => ({
  id, label: id,
  apply: (n: number) => n + 1,
  invert: (n: number) => n - 1,
});

function setup() {
  const before = push(createUndoStack({ state: 0 }), change("previous"));
  const { resolve, reject, promise } = Promise.withResolvers<boolean>();
  const move = { label: "Move", saved: promise, undo: vi.fn(async () => {}), redo: vi.fn(async () => {}) };
  return { before, move, resolve, reject, ...reserveEdit(before, move) };
}

describe("undoing a preview while a row write is pending", () => {
  it("reserves the newest undo step and waits for the write before reversing it", async () => {
    const { stack, resolve, move } = setup();
    const effect = nextUndoCommand(stack)?.onUndo?.();
    expect(move.undo).not.toHaveBeenCalled();
    const undone = undo(stack);
    expect(undone.state).toBe(1);
    expect(nextUndoCommand(undone)?.label).toBe("previous");
    resolve(true);
    await effect;
    expect(move.undo).toHaveBeenCalledOnce();
    await nextRedoCommand(undone)?.onRedo?.();
    expect(move.redo).toHaveBeenCalledOnce();
    expect(redo(undone).state).toBe(1);
  });

  it("never sends a reverse write for a failed optimistic move", async () => {
    const { stack, before, move, reject, saved, discard } = setup();
    const inverse = nextUndoCommand(stack)?.onUndo?.();
    reject(new Error("Failed write"));
    expect(await saved).toBe(false);
    await inverse;
    const undone = undo(stack);
    await nextRedoCommand(undone)?.onRedo?.();
    expect(move.undo).not.toHaveBeenCalled();
    expect(move.redo).not.toHaveBeenCalled();
    expect(discard(undone)).toBe(before);
  });

  it("restores a previous redo branch even when history is at its limit", () => {
    const previous = push(createUndoStack({ limit: 1, state: 0 }), change("existing"));
    const { move, resolve } = setup();
    resolve(false);
    for (const history of [previous, undo(previous)]) {
      const { stack, discard } = reserveEdit(history, move);
      expect(discard(stack)).toBe(history);
    }
  });

  it("keeps subsequent commands and respects undoing past the failed action", () => {
    const { stack, discard, resolve } = setup();
    resolve(false);
    const after = discard(push(stack, change("next")));
    expect(after.entries.map(e => e.command.label)).toEqual(["previous", "next"]);
    expect(after.state).toBe(2);
    const rewound = discard(undo(undo(stack)));
    expect(rewound.state).toBe(0);
    expect(nextRedoCommand(rewound)?.label).toBe("previous");
    expect(discard(rewound)).toBe(rewound);
  });
});
