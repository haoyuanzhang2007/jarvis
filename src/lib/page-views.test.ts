import { describe, it, expect } from "vitest";
import { emptyViews, pageVisit, viewBuckets, viewPlot } from "./page-views";
describe("device page views", () => {
  it("plots multiple visits and the single device viewer separately", () => {
    const graph = viewPlot([{ count: 0 }, { count: 4 }, { count: 1 }]);
    expect(graph.views).toBe("0,100 50,0 100,75");
    expect(graph.viewers).toBe("0,100 50,75 100,75");
    expect(graph.ticks).toEqual([1, 2, 3, 4]);
    expect(viewPlot([{ count: 0 }]).views).toBe("50,100");
  });

  it("sums inclusive calendar ranges and never fills missing days with visits", () => {
    const now = new Date(2026, 2, 8, 2);
    const days = [new Date(2026, 2, 1), new Date(2026, 2, 2), now, now];
    const record = days.reduce(pageVisit, emptyViews());
    const last = viewBuckets(record, 7, now);
    expect(last.total).toBe(3);
    expect(last.points.map((p) => p.count)).toEqual([1, 0, 0, 0, 0, 0, 2]);
    expect(viewBuckets(record, 28, now).total).toBe(4);
    expect(viewBuckets(record, 90, now).points).toHaveLength(90);
    expect(viewBuckets(emptyViews(), "all", now).total).toBe(0);
  });
  it("does not record visits while paused", () => {
    const history = { ...emptyViews(), disabled: true };
    expect(pageVisit(history, new Date())).toBe(history);
  });
  it("keeps totals over leap days and across years in compact all-time graphs", () => {
    const first = new Date(2024, 1, 29);
    const end = new Date(2025, 0, 31);
    const history = [first, first, end].reduce(pageVisit, emptyViews());
    const all = viewBuckets(history, "all", end);
    expect(all.points).toHaveLength(12);
    expect(all.points[0].count).toBe(2);
    expect(all.points.at(-1)?.count).toBe(1);
    expect(all.total).toBe(3);
    expect(viewBuckets(history, "all", new Date(2037, 0, 12)).interval).toBe(
      "year",
    );
  });
});
