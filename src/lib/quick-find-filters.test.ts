import { describe, expect, it } from "vitest";
import {
  DEFAULT_SEARCH_FILTERS, isFiltered, searchDayRange, searchDescendants, searchDestinations,
} from "./quick-find-filters";

describe("desktop search constraints", () => {
  const pages = [
    { id: "a", parentId: null }, { id: "b", parentId: "a" },
    { id: "c", parentId: "b" }, { id: "d", parentId: "outside" },
  ];
  it("collects the union of selected subtrees and stops at unreadable edges", () => {
    expect(searchDescendants(pages, ["b", "a", "outside"])).toEqual(new Set(["b", "c"]));
    expect(searchDescendants(pages, ["b"])).toEqual(new Set(["c"]));
    expect(searchDescendants(pages, ["outside"])).toEqual(new Set());
    expect(searchDescendants([{ id: "a", parentId: "a" }], ["a"])).toEqual(new Set());
  });
  it("uses local calendar days across month boundaries with an exclusive end", () => {
    const now = new Date(2026, 0, 2, 17);
    expect(searchDayRange(7, "createdAt", now)).toEqual({
      field: "createdAt", from: +new Date(2025, 11, 27), until: +new Date(2026, 0, 3),
    });
    expect(searchDayRange(1, "updatedAt", now).from).toBe(+new Date(2026, 0, 2));
  });
  it("doesn't switch empty quick find into search until a constraint is set", () => {
    expect(isFiltered(DEFAULT_SEARCH_FILTERS)).toBe(false);
    expect(isFiltered({ ...DEFAULT_SEARCH_FILTERS, order: "editedAsc" })).toBe(true);
    expect(isFiltered({ ...DEFAULT_SEARCH_FILTERS, titleOnly: true })).toBe(true);
  });
  it("resolves Chinese and English route names and keeps guest tools scoped", () => {
    expect(searchDestinations("  设置 ", true)[0].page).toBe("/settings");
    expect(searchDestinations("HoMe", false)[0].page).toBe("");
    expect(searchDestinations("trash", false)).toEqual([]);
    expect(searchDestinations("", true)).toEqual([]);
  });
});
