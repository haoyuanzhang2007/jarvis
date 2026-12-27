import { describe, it, expect } from "vitest";
import {
  applyView,
  parseViewConfig,
  type ViewConfig,
} from "@/lib/database-query";
import {
  columnSort,
  headerFilter,
  setHeaderFilter,
  wrapColumn,
} from "./column-actions";
const props = [
  { id: "p", name: "Name", type: "TEXT", config: { primary: true } },
];
const rows = ["Banana", "Apple", "Mulberry"].map((title) => ({
  id: title,
  title,
  propertyValues: [],
  icon: null,
}));
const names = (config: ViewConfig) =>
  applyView(rows, props, parseViewConfig(JSON.stringify(config))).rows.map(
    (r) => r.title,
  );
const rule = { operator: "starts_with", value: "A" } as const;

describe("Table column actions", () => {
  it("keeps multi-sort priority while changing one key and restores manual order after clearing", () => {
    const asc = columnSort({}, "p", "asc");
    expect(names(asc)).toEqual(["Apple", "Banana", "Mulberry"]);
    const more = columnSort(asc, "q", "desc");
    expect(
      columnSort(more, "p", "desc").sorts.map((s) => s.propertyId),
    ).toEqual(["p", "q"]);
    expect(names(columnSort(asc, "p"))).toEqual(rows.map((r) => r.title));
  });
  it("modifies only the first direct test and preserves OR and repeated tests", () => {
    const cfg: ViewConfig = {
      filterMode: "or",
      filters: [
        { propertyId: "p", operator: "contains", value: "y" },
        { propertyId: "p", operator: "is", value: "Banana" },
      ],
    };
    const updated = { ...cfg, ...setHeaderFilter(cfg, "p", rule) };
    expect(names(updated)).toEqual(["Banana", "Apple"]);
    expect(names({ ...updated, ...setHeaderFilter(updated, "p") })).toEqual([
      "Banana",
    ]);
    expect(names(cfg)).toEqual(["Banana", "Mulberry"]);
  });
  it("adds and clears a rule alongside the nested legacy tree, never surfacing old flat filters", () => {
    const cfg: ViewConfig = {
      filterTree: [
        { or: [{ propertyId: "p", operator: "contains", value: "e" }] },
      ],
      filters: [{ propertyId: "p", operator: "contains", value: "zzz" }],
    };
    const next = { ...cfg, ...setHeaderFilter(cfg, "p", rule) };
    expect(names(next)).toEqual(["Apple"]);
    expect(names({ ...next, ...setHeaderFilter(next, "p") })).toEqual([
      "Apple",
      "Mulberry",
    ]);
    const single = { ...cfg, filterTree: [{ propertyId: "p", ...rule }] };
    expect(names({ ...single, ...setHeaderFilter(single, "p") })).toHaveLength(
      3,
    );
  });
  it("uses the builder first, preserving stable ids and subgroups", () => {
    const cfg: ViewConfig = {
      filterBuilder: {
        op: "and",
        id: "root",
        children: [
          { id: "a", propertyId: "p", op: "contains", value: "a" },
          {
            id: "b",
            op: "or",
            children: [
              { id: "c", propertyId: "p", op: "contains", value: "e" },
            ],
          },
        ],
      },
      filters: [{ propertyId: "p", operator: "contains", value: "zzz" }],
    };
    const next = { ...cfg, ...setHeaderFilter(cfg, "p", rule) };
    expect(headerFilter(next, "p")).toEqual({ propertyId: "p", ...rule });
    expect(next.filterBuilder?.children[0].id).toBe("a");
    expect(next.filterBuilder?.children[1]).toBe(
      cfg.filterBuilder?.children[1],
    );
    expect(names(next)).toEqual(["Apple"]);
    const clear = setHeaderFilter(next, "p");
    expect(headerFilter(clear, "p")).toBeUndefined();
    expect(names(clear)).toEqual(["Apple", "Mulberry"]);
  });
  it("normalizes a per-view wrap list without changing the other columns", () => {
    const config = parseViewConfig({
      wrapColumnIds: ["p", null, "p", "q", ""],
    });
    expect(config.wrapColumnIds).toEqual(["p", "q"]);
    expect(parseViewConfig(wrapColumn(config, "p")).wrapColumnIds).toEqual([
      "q",
    ]);
    expect(parseViewConfig(wrapColumn({ wrapColumnIds: ["p"] }, "p"))).toEqual(
      {},
    );
  });
});
