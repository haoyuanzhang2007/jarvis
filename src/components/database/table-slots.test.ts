import { describe, expect, it } from "vitest";
import { slotsByGroup, tableSlots } from "./table-slots";
const [a, b, c] = [{ id: "1" }, { id: "2" }, { id: "3" }];
const groups = [
  { key: "red", rows: [b, a] },
  { key: "blue", rows: [a, c] },
];
describe("Table rows under multi-select groups", () => {
  it("animates both occurrences but selects the row only once in visual order", () => {
    const { slots, visibleRows } = tableSlots([a, b, c], groups, {});
    expect(new Set(slots.map((s) => s.key)).size).toBe(4);
    expect(visibleRows).toEqual([b, a, c]);
    expect(
      slotsByGroup(slots)
        .get("blue")
        ?.map((s) => s.row),
    ).toEqual([a, c]);
  });
  it("keeps the remaining occurrence visible when the first group closes", () => {
    const { slots, visibleRows } = tableSlots([a, b, c], groups, { red: true });
    expect(visibleRows).toEqual([a, c]);
    expect(slotsByGroup(slots).has("red")).toBe(false);
    expect(slots[0].key).toEqual(
      tableSlots([a, b, c], groups, {}).slots[2].key,
    );
  });
  it("leaves grouping without leaking collapsed rows or duplicates", () => {
    expect(
      tableSlots([a, b, c], null, { red: true, blue: true }).slots.map(
        (s) => s.key,
      ),
    ).toEqual(["1", "2", "3"]);
  });
});
