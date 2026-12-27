import { describe, it, expect } from "vitest";
import type { DBRow } from "./database-types";
import {
  mergeLoadedRows,
  planRowRefresh,
  updateLoadedCell,
} from "./loaded-rows";

const row = (position: number): DBRow => ({
  id: "r" + position,
  position,
  title: "item " + position,
  icon: null,
  propertyValues: [
    { propertyId: "notes", value: { text: "original" } },
    { propertyId: "status", value: { id: "todo" } },
  ],
});
const head = [row(1), row(2)];
const rows = [row(3), row(4), row(5)];
const window = {
  head,
  rows,
  hasMore: true,
  peekId: undefined,
  through: rows[2],
};
describe("database changes after loading another window", () => {
  it("keeps other columns, and treats zero or false as values", () => {
    expect(updateLoadedCell(rows[0], "other", "status", false)).toBe(rows[0]);
    const patched = updateLoadedCell(rows[0], "r3", "status", false);
    expect(patched.propertyValues).toEqual([
      rows[0].propertyValues[0],
      { propertyId: "status", value: false },
    ]);
    expect(
      updateLoadedCell(patched, "r3", "status", null).propertyValues,
    ).toEqual([rows[0].propertyValues[0]]);
    expect(
      updateLoadedCell(patched, "r3", "n", 0).propertyValues.at(-1)?.value,
    ).toBe(0);
    expect(rows[0].propertyValues.at(-1)?.value).toEqual({ id: "todo" });
  });
  it("does not re-query an unrelated grid and narrows a multi-page edit to visible ids", () => {
    expect(planRowRefresh("db1", window, ["page", "r7"], "db2")).toEqual({
      refreshHead: false,
      tail: new Set(),
    });
    expect(planRowRefresh("db1", window, ["page", "r3", "r3", "r2"])).toEqual({
      refreshHead: true,
      tail: new Set(["r3"]),
    });
    expect(planRowRefresh("db1", window, ["db1"])).toEqual({
      refreshHead: true,
      tail: new Set(["r3", "r4", "r5"]),
    });
    expect(planRowRefresh("db1", { ...window, peekId: "r9" }, ["r9"])).toEqual({
      refreshHead: false,
      tail: new Set(["r9"]),
    });
    expect(planRowRefresh("db1", window, ["r8"], "db1")).toEqual({
      refreshHead: true,
      tail: new Set(["r8"]),
    });
  });
  it("never revives a removed row or overwrites a new local change with an old response", () => {
    const fresh = updateLoadedCell(rows[1], "r4", "notes", {
      text: "just typed",
    });
    const snapshot = new Map(rows.map((r) => [r.id, r]));
    const current = [fresh, rows[2]];
    const read = mergeLoadedRows(current, snapshot, [row(3), row(4), row(6)]);
    expect(read).toEqual([fresh]);
    expect(mergeLoadedRows([fresh], snapshot, [])[0]).toBe(fresh);
    expect(mergeLoadedRows(current, new Map(), [row(2)])).toBe(current);
  });
  it("puts restored rows back in key order and preserves the last loaded boundary", () => {
    const sent = new Map([
      ["r4", undefined],
      ["r5", undefined],
      ["r6", undefined],
    ]);
    const response = [row(6), row(5), row(4)];
    expect(
      mergeLoadedRows([row(3)], sent, response, true, window.through),
    ).toEqual(rows);
    expect(
      mergeLoadedRows([row(3)], sent, response, false, window.through),
    ).toEqual([...rows, row(6)]);
    expect(
      mergeLoadedRows([row(3), row(5)], sent, response, true, window.through),
    ).toEqual(rows);
  });
  it("refreshes existing rows in order, removing a row moved to a different database", () => {
    const snapshot = new Map(rows.map((r) => [r.id, r]));
    const edited = { ...rows[0], title: "agent" };
    const result = mergeLoadedRows(rows, snapshot, [row(5), edited]);
    expect(result).toEqual([edited, rows[2]]);
  });
});
