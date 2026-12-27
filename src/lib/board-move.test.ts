import { describe, expect, it } from "vitest";
import { changeAxis, placeCard, previewDrop, reverseBoardMove, selectedIds } from "./board-move";

describe("board drop gaps and lane transitions", () => {
  const p = { id: "tags", type: "MULTI_SELECT" };
  const cell = { optionIds: ["draft", "urgent"] };
  const from = ["A", "B", "C", "D", "E"];
  it("moves up, down and across without moving unrelated slots", () => {
    expect(placeCard(from, ["A", "C", "E"], "E", 0)).toEqual(["E", "B", "A", "D", "C"]);
    expect(placeCard(from, ["A", "C", "E"], "A", 3)).toEqual(["C", "B", "E", "D", "A"]);
    expect(placeCard(from, ["C", "E"], "B", 1)).toEqual(["A", "C", "B", "D", "E"]);
    expect(placeCard(from, ["C", "E"], "C", 1)).toBeUndefined();
    expect(placeCard(from, ["C", "E"], "C", -1)).toBeUndefined();
    expect(placeCard(from, ["C", "X"], "C", 1)).toBeUndefined();
  });
  it("keeps unrelated tags, avoids duplicates and distinguishes removal from replacement", () => {
    expect(changeAxis(p, cell, "draft", "done")?.after).toEqual(["urgent", "done"]);
    expect(changeAxis(p, cell, "draft", "urgent")?.after).toEqual(["urgent"]);
    expect(changeAxis(p, cell, "draft", "draft")).toBeUndefined();
    expect(changeAxis(p, cell, "draft", null)?.after).toEqual([]);
    expect(selectedIds(null)).toEqual([]);
  });
  it("previews a paired move without mutating input and reverses the same values", () => {
    const rows = from.map(id => ({ id, propertyValues: [{ propertyId: p.id, value: cell }] }));
    const move = { rowId: "C", fields: [changeAxis(p, cell, "draft", "done")!], order: { before: [], after: from } };
    const next = previewDrop(rows, { ...move, placed: ["C"] });
    expect(next[0]).toEqual({ id: "C", propertyValues: [{ propertyId: "tags", value: { optionIds: ["urgent", "done"] } }] });
    expect(next[1]).toBe(rows[0]);
    expect(previewDrop(next, { ...reverseBoardMove(move), placed: from })).toEqual(rows);
    expect(reverseBoardMove(reverseBoardMove(move))).toEqual(move);
  });
});
