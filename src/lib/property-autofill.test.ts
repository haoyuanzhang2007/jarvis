import { describe, it, expect } from "vitest";
import {
  hasAutofill,
  fieldAutofill,
  fieldPrompt,
  validBasicPrompt,
  fillShape,
  optionList,
  parseOptionResult,
  type FillShape,
} from "./property-autofill";
import { autofillOptions, matchesExpectation } from "./autofill-batch";
const options = [
  { id: "q1", name: "One, A", color: "red" },
  { id: "q2", name: "二", color: "blue" },
];
const basic = { prompt: "Label the record." };
const tags = {
  id: "tags",
  name: "Labels",
  type: "MULTI_SELECT",
  config: { options, autofill: basic },
};
const shape = fillShape(tags)!;
const single: FillShape = { ...shape, type: "SELECT" };

describe("Basic Autofill on standard columns", () => {
  it("keeps regular columns manual unless specifically configured", () => {
    for (const type of ["TEXT", "SELECT", "MULTI_SELECT"]) {
      expect(hasAutofill({ type, config: { ...basic } })).toBe(false);
      expect(fieldPrompt({ ...tags, type })).toBe(basic.prompt);
      expect(
        fieldAutofill({
          ...tags,
          type,
          config: { primary: true, autofill: basic },
        }),
      ).toBeUndefined();
    }
    for (const type of ["STATUS", "FILES", "BUTTON", "NUMBER"])
      expect(hasAutofill({ ...tags, type })).toBe(false);
    expect(fieldAutofill({ type: "AI_AUTOFILL", config: basic })).toEqual(
      basic,
    );
  });
  it("cannot redirect a regular column or enable unattended writes via its prompt", () => {
    for (const raw of [
      { ...basic, targetPropertyId: "q2" },
      { ...basic, onCreate: true },
      { prompt: " " },
      { prompt: "a".repeat(2001) },
      null,
      1,
    ]) {
      expect(validBasicPrompt(raw)).toBeNull();
    }
    expect(
      fieldAutofill({
        ...tags,
        config: { autofill: { ...basic, targetPropertyId: "q2" } },
      }),
    ).toBeUndefined();
    expect(validBasicPrompt({ prompt: "  Test  " })).toEqual({
      prompt: "Test",
    });
  });
  it("keeps IDs and styling out of the prompt and resolves only permitted numbers", () => {
    expect(JSON.parse(optionList(shape))).toEqual([
      { number: 1, name: "One, A" },
      { number: 2, name: "二" },
    ]);
    expect(parseOptionResult(single, "[ 2 ]")).toEqual({
      cell: { optionId: "q2" },
      display: "二",
    });
    expect(parseOptionResult(shape, "[2,1]")).toEqual({
      cell: { optionIds: ["q2", "q1"] },
      display: "二, One, A",
    });
    expect(parseOptionResult(single, "[1,2]")).toBeNull();
    for (const answer of [
      "[]",
      "1",
      "[1.5]",
      "[2,2]",
      "[0]",
      "[3]",
      "[1,null]",
      '["q1"]',
      '["1"]',
      "1,2",
      "[1] verified",
      "[[1]]",
      "not JSON",
    ]) {
      expect(parseOptionResult(shape, answer)).toBeNull();
    }
  });
  it("rejects missing or duplicate option ids, empty labels and mixed invalid entries", () => {
    for (const values of [
      [],
      [...options, null],
      [options[1], options[1]],
      [{ id: "a", name: "" }],
      ["oops"],
    ]) {
      expect(
        fillShape({ ...tags, config: { options: values } })?.options,
      ).toEqual([]);
    }
  });
  it("invalidates an open queue after option changes without treating tint as data", () => {
    const row = {
      id: "row",
      title: "Example",
      propertyValues: [{ propertyId: "tags", value: { optionIds: [] } }],
    };
    const plan = autofillOptions([row], new Set(), tags).empty;
    expect(plan.config).toEqual(basic);
    const expectCell = {
      ...plan,
      before: plan.cells[0].before,
      databaseId: "db",
    };
    const matches = (next: typeof tags) =>
      matchesExpectation(
        expectCell,
        "db",
        basic,
        "tags",
        row,
        next.type,
        fillShape(next),
      );
    expect(matches(tags)).toBe(true);
    expect(matches({ ...tags, type: "SELECT" })).toBe(false);
    expect(
      matches({
        ...tags,
        config: { ...tags.config, options: options.slice().reverse() },
      }),
    ).toBe(false);
    expect(
      matches({
        ...tags,
        config: {
          ...tags.config,
          options: options.map((x) => ({ ...x, name: "changed" })),
        },
      }),
    ).toBe(false);
    expect(
      matches({
        ...tags,
        config: {
          ...tags.config,
          options: options.map((x) => ({ ...x, color: "purple" })),
        },
      }),
    ).toBe(true);
  });
});
