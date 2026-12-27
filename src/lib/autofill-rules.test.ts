import { describe, expect, it } from "vitest";
import {
  applicableRules,
  bindingOf,
  manualOnly,
  mergeLocalEdit,
  parseRules,
} from "./autofill-rules";
import { autofillOptions } from "./autofill-batch";
import { fillShape } from "./property-autofill";

const rule = {
  ...manualOnly,
  update: true,
  databaseId: "db",
  propertyId: "p",
  binding: "d".repeat(64),
};
const update = mergeLocalEdit(undefined, {
  databaseId: "db",
  rowId: "r",
  propertyId: "other",
});
describe("local opt-in after successful edits", () => {
  it("discards unrecognized, incomplete, disabled and duplicate device settings", () => {
    expect(parseRules("null")).toEqual([]);
    expect(parseRules("x")).toEqual([]);
    expect(
      parseRules(
        JSON.stringify([
          { ...rule, binding: "" },
          rule,
          rule,
          { ...rule, propertyId: "b", update: false },
          { ...rule, propertyId: "c", update: "true" },
        ]),
      ),
    ).toEqual([rule]);
  });
  it("coalesces the initial name and first edits into the same creation", () => {
    const create = mergeLocalEdit(undefined, {
      created: true,
      databaseId: "db",
      rowId: "r",
    });
    const renamed = mergeLocalEdit(create, { rowId: "r", propertyId: "title" });
    expect(applicableRules([rule], renamed)).toEqual([]);
    expect(applicableRules([{ ...rule, create: true }], renamed)).toHaveLength(
      1,
    );
    expect(renamed.databaseId).toBe("db");
  });
  it("will not run on the person's own edit to the target, or for another database", () => {
    const changed = mergeLocalEdit(update, { rowId: "r", propertyId: "p" });
    expect(applicableRules([rule], changed)).toEqual([]);
    expect(
      applicableRules([rule], mergeLocalEdit(changed, { rowId: "r" })),
    ).toEqual([]);
    expect(
      applicableRules([{ ...rule, databaseId: "elsewhere" }], update),
    ).toEqual([]);
    expect(applicableRules([rule], update)).toEqual([rule]);
  });
  it.each(["TEXT", "SELECT", "MULTI_SELECT"])(
    "binds only the currently published %s instruction",
    async (type) => {
      const field = {
        id: "p",
        name: "Memo",
        type,
        config: {
          autofill: { prompt: "Give a label" },
          options: [{ id: "a", name: "A" }],
        },
      };
      const plan = autofillOptions([], new Set(), field).view;
      const signature = await bindingOf({
        sourceType: type,
        name: "Memo",
        config: { prompt: "Give a label" },
        shape: fillShape(field),
      });
      expect(signature).toMatch(/^[0-9a-f]{64}$/);
      expect(await bindingOf(plan)).toBe(signature);
      expect(
        await bindingOf({ ...plan, config: { prompt: "Unapproved" } }),
      ).not.toBe(signature);
      expect(await bindingOf({ ...plan, name: "Other" })).not.toBe(signature);
    },
  );
});
