import { describe, expect, it } from "vitest";
import { needsAllRows } from "./database-windows";

describe("database window demand", () => {
  it("keeps an ordinary first paint small", () => {
    expect(needsAllRows("TABLE", {}, "   ")).toBe(false);
    expect(needsAllRows("LIST", { sorts: [] }, "")).toBe(false);
    expect(needsAllRows("FORM", {}, "form body")).toBe(false);
  });
  it("finishes the scoped scan for searches, aggregates and nonlocal order", () => {
    expect(needsAllRows("TABLE", {}, "999")).toBe(true);
    expect(needsAllRows("TABLE", { groupByPropertyId: "tags" }, "")).toBe(true);
    expect(needsAllRows("TABLE", { itemOrder: ["tail","first"] }, "")).toBe(true);
    expect(needsAllRows("TABLE", {}, "", true)).toBe(true);
    for (const type of ["CHART","DASHBOARD","CUSTOM","BOARD","CALENDAR","TIMELINE","MAP"])
      expect(needsAllRows(type, {}, "")).toBe(true);
  });
});
