import { describe, expect, it } from "vitest";
import { parseViewConfig } from "./database-query";
import { inViewOrder, moveToSlot, readOrder, replaceVisibleOrder } from "./view-order";

describe("manual view ordering", () => {
  const rows = ["a", "b", "c", "d"];
  it("puts new rows last and updates only visible slots", () => {
    const next = replaceVisibleOrder(rows, ["x", "c", "b", "a"], ["a", "c"]);
    expect(next).toEqual(["x", "a", "b", "c", "d"]);
    const objects = rows.map(id => ({ id }));
    expect(inViewOrder(objects, next).map(row => row.id)).toEqual(rows);
    expect(inViewOrder(objects, ["c", "a"]).map(row => row.id)).toEqual(["c", "a", "b", "d"]);
    expect(objects.map(row => row.id)).toEqual(rows);
    expect(moveToSlot(rows, "c", "a")).toEqual(["c", "a", "b", "d"]);
  });
  it("never invents a duplicate row or imports an unknown id", () => {
    expect(replaceVisibleOrder(rows, undefined, ["x", "a"])).toBeUndefined();
    expect(replaceVisibleOrder(rows, undefined, ["b", "b"])).toBeUndefined();
    expect(readOrder(["constructor", "__proto__", "a", "a", "d", 21, null])).toEqual(["a", "d"]);
    expect(readOrder(Array(10_001).fill("a"))).toBeUndefined();
  });
  it("remembers the list layout across config saves and rejects invalid presets", () => {
    const config = { itemOrder: rows, list: { density: "comfortable", hideIcon: true, wrap: false } };
    expect(parseViewConfig(JSON.stringify(config))).toMatchObject(config);
    expect(parseViewConfig({ list: { density: 12, wrap: "false" }, itemOrder: [{}] })).toEqual({});
  });
});
