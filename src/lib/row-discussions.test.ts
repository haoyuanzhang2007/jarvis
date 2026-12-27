import { describe, it, expect } from "vitest";
import { rowDiscussions, mergeRowDiscussions } from "./row-discussions";

describe("row discussion updates", () => {
  it("keeps page threads and distinct property flags separate", () => {
    expect(
      rowDiscussions([
        { propertyId: null },
        { propertyId: "p1" },
        { propertyId: null },
        { propertyId: "p1" },
        { propertyId: "p2" },
      ]),
    ).toEqual({ discussionCount: 2, discussed: ["p1", "p2"] });
    expect(rowDiscussions([])).toEqual({ discussed: [] });
  });
  it("preserves newer edits, identities and order, clears counts and never appends unknown records", () => {
    const first = {
      id: "a",
      title: "Changed while waiting",
      propertyValues: [1],
      discussed: ["old"],
      discussionCount: 1,
    };
    const second = {
      id: "b",
      title: "Same",
      propertyValues: [0],
      discussed: ["x", "y"],
      discussionCount: 1,
    };
    const rows = [first, second];
    expect(
      mergeRowDiscussions(
        rows,
        new Map([["b", { discussionCount: 1, discussed: ["y", "x"] }]]),
      ),
    ).toBe(rows);
    const next = mergeRowDiscussions(
      rows,
      new Map([
        ["a", rowDiscussions([])],
        ["new", rowDiscussions([{ propertyId: null }])],
      ]),
    );
    expect(next.map((r) => r.id)).toEqual(["a", "b"]);
    expect(next[1]).toBe(second);
    expect(next[0].propertyValues).toBe(first.propertyValues);
    expect(next[0].title).toBe(first.title);
    expect(next[0].discussed).toEqual([]);
    expect(next[0].discussionCount).toBeUndefined();
    expect(first.discussed).toEqual(["old"]);
  });
});
