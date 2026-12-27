import { describe, expect, it } from "vitest";
import { readLiveChart, liveState, bindLiveChart } from "./live-chart";
import { makeVisual, readVisualFence, visualMarkdown } from "./spec";
import { visualGuide, visualInstructions } from "./guide";
import { docToMarkdown } from "@/lib/blocks";
import { fromMarkdown } from "@/server/agent/documents";

const fields = [
  { id: "primary", name: "Name", type: "TEXT" },
  { id: "progress", name: "Status", type: "STATUS" },
  { id: "hours", name: "Hours", type: "NUMBER" },
  { id: "date", name: "Starts", type: "DATE" },
];
const link = (options: Record<string, unknown> = {}) =>
  JSON.stringify({ databaseId: "work", ...options });
describe("database-live", () => {
  it("uses a dedicated fence, leaves examples inert and retains controls in portable Markdown", () => {
    const source = link({
      viewId: "quarter-1",
      chart: "bar",
      axis: "Status",
      value: "Hours",
      aggregate: "average",
      split: "date",
    });
    expect(readVisualFence("database", source, undefined, true)).toBeNull();
    const spec = readVisualFence("database-live", source)!;
    expect(spec).toEqual(makeVisual("database", source));
    const config = bindLiveChart(readLiveChart(source)!, fields)!;
    expect(config).toMatchObject({
      axis: "progress",
      value: "hours",
      aggregate: "average",
      split: "date",
    });
    const state = liveState({
      ...config,
      chart: "line",
      axis: "date",
      period: "month",
      split: undefined,
    });
    expect(state).not.toHaveProperty("databaseId");
    expect(state).not.toHaveProperty("viewId");
    const wire = visualMarkdown({ ...spec, state });
    const document = fromMarkdown(wire);
    expect(document.content[0]).toMatchObject({
      type: "interactiveVisual",
      attrs: { state, source, kind: "database" },
    });
    expect(docToMarkdown(document).trim()).toBe(wire);
    expect(
      readLiveChart(source, {
        ...state,
        databaseId: "other",
        viewId: "unfiltered",
      }),
    ).toMatchObject({
      databaseId: "work",
      viewId: "quarter-1",
      axis: "date",
      chart: "line",
      period: "month",
      split: undefined,
    });
  });
  it("rejects invalid declarations and broken field mappings", () => {
    for (const input of [
      "not json",
      "[]",
      link({ chart: "html" }),
      link({ action: "edit" }),
      link({ databaseId: "../other" }),
      link({ viewId: null }),
      link({ viewId: "" }),
      link({ viewId: "missing/../../external" }),
      link({ viewId: "__proto__" }),
      link({ axis: 1 }),
      link({ aggregate: "average" }),
      link({ sort: "rank" }),
      link({ labels: ["x"] }),
    ]) {
      expect(readLiveChart(input)).toBeNull();
      expect(() =>
        fromMarkdown(visualMarkdown(makeVisual("database", input))),
      ).toThrow();
    }
    for (const opts of [
      { axis: "retired" },
      { value: "Status" },
      { axis: "progress", split: "Status" },
    ]) {
      expect(bindLiveChart(readLiveChart(link(opts))!, fields)).toBeNull();
    }
    const ambiguous = [
      ...fields,
      { id: "second", name: "STATUS", type: "TEXT" },
    ];
    expect(
      bindLiveChart(readLiveChart(link({ axis: "Status" }))!, ambiguous),
    ).toBeNull();
    expect(
      bindLiveChart(readLiveChart(link({ axis: "progress" }))!, ambiguous)
        ?.axis,
    ).toBe("progress");
    expect(bindLiveChart(readLiveChart(link())!, fields)?.axis).toBe(
      "progress",
    );
  });
  it("gives agents working syntax without implicit requests in a selection-only preview", () => {
    expect(
      fromMarkdown(visualGuide("database").sample).content[0].attrs?.kind,
    ).toBe("database");
    expect(visualInstructions("workspace")).toContain("database-live");
    expect(visualInstructions("workspace")).toContain("viewId");
    expect(visualGuide("database").notes).toContain("query_database_view");
    expect(visualInstructions("selection", false)).not.toContain(
      "database-live",
    );
  });
});
