import { describe, expect, it } from "vitest";
import { PropertyType } from "@prisma/client";
import { filterPropertyTypes, newPropertyName, PROPERTY_TYPES, propertyTypeLabel, statusOptions } from "./property-catalog";

describe("desktop database property picker", () => {
  it("supports the real schema and localizes every property type", () => {
    expect(new Set(PROPERTY_TYPES)).toEqual(new Set(Object.values(PropertyType)));
    for (const type of PROPERTY_TYPES) {
      expect(propertyTypeLabel(type, "zh")).toBeTruthy();
      expect(filterPropertyTypes(propertyTypeLabel(type))).toContain(type);
    }
    expect(propertyTypeLabel("FUTURE")).toEqual("FUTURE");
  });
  it("searches display names, technical names and common Chinese terms", () => {
    expect(filterPropertyTypes("进度")).toEqual(["STATUS"]);
    expect(filterPropertyTypes("编辑者")).toContain("LAST_EDITED_BY");
    expect(filterPropertyTypes("multi select")).toEqual(["MULTI_SELECT"]);
    expect(filterPropertyTypes("CREATED_TIME")).toEqual(["CREATED_TIME"]);
    expect(filterPropertyTypes("nothing-here")).toHaveLength(0);
  });
  it("chooses an unused type label or preserves a typed name", () => {
    expect(newPropertyName("  Budget  ", "NUMBER", [], "en")).toBe("Budget");
    expect(newPropertyName(" ", "STATUS", ["Status 1", "status"], "en")).toBe("Status 2");
    expect(newPropertyName("", "DATE", [], "zh-CN")).toBe("日期");
    expect(statusOptions().map(choice => choice.id)).toEqual(["todo", "doing", "done"]);
  });
});
