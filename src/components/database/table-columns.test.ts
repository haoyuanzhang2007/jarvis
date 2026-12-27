import { describe, expect, it } from "vitest";
import { setColumnWidth, toggleColumnVisibility } from "@/lib/column-layout";
import { parseViewConfig, visibleColumns } from "@/lib/database-query";
import type { DBProperty } from "./database-types";
import { fitDatabaseTable, layoutPatch, previewOrder, tableColumnLayout } from "./table-columns";

const properties: DBProperty[] = [
  { id: "title", name: "Name", type: "TEXT", config: { primary: true } },
  { id: "stage", name: "Stage", type: "STATUS", config: null },
  { id: "done", name: "Done", type: "CHECKBOX", config: null },
];
const ids = properties.map(p => p.id);

describe("table view layout", () => {
  it("fits loaded data, including offscreen rows, without losing hidden widths or order", () => {
    const layout = tableColumnLayout(properties, { visiblePropertyIds: ["stage"] }, "title");
    const rows = Array.from({ length: 80 }, (_, i) => ({
      id: String(i), title: i === 79 ? "Very long row title ".repeat(12) : "A", icon: null, propertyValues: [],
    }));
    const next = fitDatabaseTable(layout, properties, rows, null, () => "Ready");
    expect(next.order).toEqual(layout.order);
    expect(next.hidden).toEqual({ done: true });
    expect(next.widths.done).toBe(layout.widths.done);
    expect(next.widths.title).toBeGreaterThan(next.widths.stage * 2);
    expect(next.widths.title + next.widths.stage).toBe(960 - 85);
    expect(layout.widths.title).toBe(286);
    const restored = tableColumnLayout(properties, parseViewConfig(layoutPatch(next, ids, "title")), "title");
    expect(restored).toEqual(next);
  });

  it("keeps a width with its property across save, reload and schema changes", () => {
    const base = tableColumnLayout(properties, {}, "title");
    const patch = layoutPatch(setColumnWidth(base, "stage", 327), ids, "title");
    const config = parseViewConfig(JSON.stringify(patch));
    const next = tableColumnLayout([properties[1], properties[0]], config, "title");
    expect(next.order).toEqual(["stage", "title"]);
    expect(next.widths).toEqual({ stage: 327, title: 286 });
    expect(base.widths.stage).toBe(166);
    expect(config.visiblePropertyIds).toBeUndefined();
  });

  it("keeps legacy visibility on resize and never hides the primary field", () => {
    const base = tableColumnLayout(properties, { visiblePropertyIds: ["stage"] }, "title");
    const changed = toggleColumnVisibility(setColumnWidth(base, "title", 1000), "title");
    const config = parseViewConfig(layoutPatch(changed, ids, "title"));
    const next = tableColumnLayout(properties, config, "title");
    expect(next.widths.title).toBe(800);
    expect(next.hidden).toEqual({ done: true });
    expect(visibleColumns(properties, config).map(p => p.id)).toEqual(["title", "stage"]);
    const reveal = layoutPatch(toggleColumnVisibility(next, "done"), ids, "title");
    expect(reveal.visiblePropertyIds).toBeUndefined();
    expect(visibleColumns(properties, reveal).map(p => p.id)).toEqual(ids);
  });

  it("retains a primary-only layout and uses column defaults after corrupt input", () => {
    const next = tableColumnLayout(properties, { columnLayout: "bad", visiblePropertyIds: [] }, "title");
    expect(layoutPatch(next, ids, "title").visiblePropertyIds).toEqual([]);
    expect(next.widths.done).toBe(112);
  });
});

describe("side peek navigation", () => {
  const rows = ["a", "b", "c"].map(id => ({ id }));
  it("follows the rendered order, skips folded rows and ignores links to other pages", () => {
    expect(previewOrder(["c", "b", "other", "b"], rows, "c")).toEqual(["c", "b"]);
  });
  it("falls back to the active result set for new rows", () => {
    expect(previewOrder([], rows, "b")).toEqual(["a", "b", "c"]);
  });
});
