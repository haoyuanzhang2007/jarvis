import { describe, expect, it, vi } from "vitest";
import {
  activeDatabase,
  activeRowSelection,
  clearSelectedRows,
  exposeView,
  subscribeView,
  visibleRowSnapshot,
} from "./agent-view";

describe("desktop database selection in chat", () => {
  it("keeps the user's selected rows at the page cap and signals a truncated result", () => {
    const rows = Array.from({ length: 1100 }, (_, i) => ({ id: "r" + i }));
    const pick = visibleRowSnapshot(rows, ["r1099", "missing", "r0", "r1098"], false);
    expect(pick.partial).toBe(true);
    expect(pick.selected).toEqual(["r0", "r1098", "r1099"]);
    expect(pick.selectionIncomplete).toBe(false);
    expect(pick.rowIds).toHaveLength(1000);
    expect(pick.rowIds.slice(-2)).toEqual(["r1098", "r1099"]);
    expect(
      visibleRowSnapshot(
        rows,
        rows.map((r) => r.id),
        false,
      ).selectionIncomplete,
    ).toBe(true);
    expect(visibleRowSnapshot(rows.slice(0, 1), [], true).partial).toBe(true);
  });
  it("does not rerender chat for unrelated table edits or clear a later selection", async () => {
    const clear = vi.fn(),
      notify = vi.fn(),
      stop = subscribeView(notify);
    const data = {
      databaseId: "db",
      viewId: "table",
      rowIds: ["r", "s"],
      selected: ["r"],
      peekId: null,
      partial: false,
      weekStart: 1,
      locale: "en",
    };
    const release = exposeView(data, clear);
    await Promise.resolve();
    expect(activeDatabase("elsewhere")).toBeUndefined();
    const old = activeRowSelection("db")!;
    clearSelectedRows(old);
    expect(clear).toHaveBeenCalledTimes(1);
    release();
    const turn = exposeView({ ...data, rowIds: ["s", "r"] }, clear);
    await Promise.resolve();
    expect(notify).toHaveBeenCalledTimes(1);
    const next = exposeView({ ...data, selected: ["s"], peekId: "s" }, clear);
    turn();
    clearSelectedRows(old);
    expect(clear).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(activeRowSelection("db")?.peekId).toBe("s");
    expect(notify).toHaveBeenCalledTimes(2);
    next();
    stop();
    await Promise.resolve();
    expect(activeRowSelection("db")).toBeUndefined();
  });
});
