import { describe, expect, it } from "vitest";
import {
  autofillOptions,
  emptyAutofillValue,
  historyGroups,
  matchesExpectation,
} from "./autofill-batch";
import { invertCellChanges } from "./bulk-cells";
const field = {
  id: "ai",
  name: "Brief",
  config: { prompt: "Describe the row." },
};
const row = (id: string, text?: string, locked = false) => ({
  id,
  title: id,
  locked,
  propertyValues: text == null ? [] : [{ propertyId: "ai", value: { text } }],
});
describe("database autofill queues", () => {
  it("uses only the visible selection, skipping repeated and locked rows", () => {
    const plans = autofillOptions(
      [
        row("b", " "),
        row("a", "Edited"),
        row("a", "Old"),
        row("c"),
        row("x", "", true),
      ],
      new Set(["a", "x", "hidden"]),
      field,
    );
    expect(plans.view.cells.map((c) => c.rowId)).toEqual(["b", "a", "c"]);
    expect(plans.empty.cells.map((c) => c.rowId)).toEqual(["b", "c"]);
    expect(plans.selected.cells).toEqual([
      { rowId: "a", before: { text: "Edited" } },
    ]);
    expect(emptyAutofillValue({ text: "0" })).toBe(false);
    expect(emptyAutofillValue({ number: 0 })).toBe(false);
  });
  it("rechecks instructions and current value before calling a model", () => {
    const plan = autofillOptions([row("A")], new Set(), field).view;
    const expected = {
      databaseId: "db",
      config: plan.config,
      targetId: plan.targetId,
      before: null,
      primary: false,
    };
    expect(
      matchesExpectation(expected, "db", plan.config, "ai", row("A")),
    ).toBe(true);
    expect(
      matchesExpectation(expected, "db", plan.config, "ai", row("A", "Edited")),
    ).toBe(false);
    expect(
      matchesExpectation(expected, "db", { prompt: "new" }, "ai", row("A")),
    ).toBe(false);
    expect(
      matchesExpectation(expected, "other", plan.config, "ai", row("A")),
    ).toBe(false);
    expect(
      matchesExpectation(expected, "db", plan.config, "other", row("A")),
    ).toBe(false);
  });
  it("uses the title rather than an absent primary cell", () => {
    const plans = autofillOptions(
      [row("Heading"), row("")],
      new Set(),
      { ...field, config: { ...field.config, targetPropertyId: "title" } },
      "title",
    );
    expect(plans.view.primary).toBe(true);
    expect(plans.empty.cells).toEqual([{ rowId: "", before: { text: "" } }]);
  });
  it("keeps undo within the action limit without dropping or reordering changes", () => {
    const changes = Array.from({ length: 1002 }, (_, i) => ({
      rowId: "r" + i,
      before: null,
      after: { text: i > 999 ? "字".repeat(80000) : "ok" },
    }));
    const groups = historyGroups(changes);
    expect(groups.map((g) => g.length)).toEqual([1000, 2]);
    expect(groups.flat()).toEqual(changes);
    expect(invertCellChanges(invertCellChanges(changes))).toEqual(changes);
    expect(
      historyGroups(Array(4).fill(changes[1001])).map((g) => g.length),
    ).toEqual([3, 1]);
  });
});
