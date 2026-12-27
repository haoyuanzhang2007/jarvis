import { describe, it, expect } from "vitest";
import { applyView } from "@/lib/database-query";
import { isLiveCursor } from "./live-chart";
import { planLiveView } from "./live-chart-view";

const fields = [
  { id: "title", name: "Title", type: "TEXT", config: { primary: true } },
  { id: "score", name: "Score", type: "NUMBER", config: null },
];
const row = (n: number, title: string) => ({
  id: String(n),
  title,
  icon: null,
  propertyValues: [{ propertyId: "score", value: { number: n } }],
});
const rows = [
  row(1, "Week A"),
  row(2, "Week B"),
  row(3, "Study A"),
  row(4, "Test A"),
];
const view = (config: unknown, type = "TABLE") => ({
  id: "active",
  type,
  updatedAt: new Date("2026-12-24T00:00:00Z"),
  config,
});
const plan = (config: unknown) => planLiveView(view(config), fields);
const score = { propertyId: "score", operator: "gte", value: "2" };
const title = { propertyId: "title", operator: "contains", value: "A" };

describe("Saved view membership in live reports", () => {
  it("keeps the nested filter expression and excludes sorts and unrelated inactive predicates", () => {
    const result = plan({
      filters: [{ ...score, propertyId: "deleted" }],
      filterTree: [
        {
          and: [
            score,
            { or: [title, { ...score, operator: "is", value: "8" }] },
          ],
        },
      ],
      sorts: [{ propertyId: "score", direction: "desc" }],
    });
    expect(result?.fields).toEqual(new Set(["score", "title"]));
    expect(
      applyView(rows, fields, result!.config).rows.map((r) => r.id),
    ).toEqual(["3", "4"]);
  });
  it("respects the same builder priority as a saved database view", () => {
    const result = plan({
      filterBuilder: {
        id: "group",
        op: "or",
        children: [
          { id: "one", propertyId: "score", op: "is", value: "4" },
          {
            id: "sub",
            op: "and",
            children: [
              { id: "two", propertyId: "score", op: "lt", value: "2" },
            ],
          },
        ],
      },
      filters: [title],
    });
    expect(result?.fields).toEqual(new Set(["score"]));
    expect(
      applyView(rows, fields, result!.config).rows.map((r) => r.id),
    ).toEqual(["1", "4"]);
  });
  it("combines a saved breakdown with a normal filter", () => {
    const result = plan({
      filters: [score],
      breakdown: {
        label: "one",
        period: "week",
        weekStart: 1,
        tests: [{ field: "title", keys: ["Week A", "Study A"] }],
      },
    });
    expect(result?.fields).toEqual(new Set(["title", "score"]));
    expect(
      applyView(rows, fields, result!.config).rows.map((r) => r.id),
    ).toEqual(["3"]);
  });
  it.each([
    { filterTree: [{ and: [score, { ...title, operator: "unexpected" }] }] },
    {
      filterBuilder: {
        id: "test",
        op: "or",
        children: [
          { id: "ok", propertyId: "title", op: "contains", value: "A" },
          { id: "bad", op: "bad" },
        ],
      },
    },
    { filters: [{ ...score, propertyId: "deleted" }] },
    { filters: [{ ...score, value: 2 }] },
    { filters: [null] },
    { breakdown: { label: "unknown", period: "none" } },
    {
      breakdown: {
        label: "one",
        period: "week",
        weekStart: 1,
        tests: [{ field: "unsupported", keys: ["A"] }],
      },
    },
  ])(
    "refuses malformed or stale filters without changing the scope (%#)",
    (config) => {
      expect(plan(config)).toBeNull();
    },
  );
  it("confines form reports to responses from one form", () => {
    expect(
      planLiveView(view({ filters: [score] }, "FORM"), fields),
    ).toMatchObject({ formId: "active", fields: new Set(), config: {} });
  });
  it("validates optional cursor metadata without changing old full-table cursors", () => {
    const cursor = { position: 1, id: "row" };
    expect(isLiveCursor(cursor)).toBe(true);
    expect(
      isLiveCursor({ ...cursor, viewRevision: plan(null)?.revision }),
    ).toBe(true);
    expect(isLiveCursor({ ...cursor, viewRevision: "x".repeat(201) })).toBe(
      false,
    );
    expect(isLiveCursor({ ...cursor, viewRevision: 17 })).toBe(false);
  });
});
