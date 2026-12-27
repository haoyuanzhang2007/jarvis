import { describe, expect, it } from "vitest";
import {
  layoutOf,
  maxCustomSource,
  newCanvas,
  placeWidget,
  readCanvas,
  resizeRow,
  widgetCount,
  type WidgetRow,
  type Widget,
} from "./dashboard";
import { customSource } from "./custom-database-view";
import { normalizeViewConfig, parseViewConfig } from "./database-query";
import { MAX_SOURCE } from "./visuals/spec";

const item = (id: string): Widget => ({ id, width: 50, kind: "LIST" });
const row = (...ids: string[]): WidgetRow => ({
  height: 300,
  items: ids.map(item),
});
const dashboard = (...rows: WidgetRow[]) => ({
  kind: "DASHBOARD" as const,
  rows,
});
const names = (rows: WidgetRow[]) =>
  rows.map((r) => r.items.map((w) => w.id).join("")).join("|");

describe("table-backed layouts", () => {
  it.each(["DASHBOARD", "CUSTOM", "FEED"] as const)(
    "round trips %s with the original filters and description",
    (kind) => {
      const canvas = newCanvas(kind);
      const config = {
        canvas,
        description: "Demo",
        sorts: [{ propertyId: "a", direction: "asc" }],
      };
      expect(parseViewConfig(JSON.stringify(config))).toMatchObject(config);
      expect(layoutOf({ type: "TABLE", config })).toBe(kind);
      expect(layoutOf({ type: "BOARD", config })).toBe("BOARD");
      expect(layoutOf({ type: "TABLE", config: {} })).toBe("TABLE");
    },
  );
  it("refuses broken layouts as a unit", () => {
    const full = [
      row("a", "b", "c", "d"),
      row("e", "f", "g", "h"),
      row("i", "j", "k", "l"),
    ];
    expect(widgetCount(full)).toBe(12);
    expect(readCanvas(dashboard(...full))).toEqual(dashboard(...full));
    for (const bad of [
      dashboard(...full, row("x")),
      dashboard(row("a", "b", "c", "d", "e")),
      dashboard(row("a", "a")),
      dashboard(row("bad id")),
      dashboard(row()),
      { kind: "DASHBOARD", rows: [{ items: [{ id: "a", kind: "FORM" }] }] },
      { kind: "CUSTOM", fields: ["ok"], html: "a".repeat(maxCustomSource + 1) },
      { kind: "CUSTOM", fields: ["ok"], html: "x\0y" },
      { kind: "CUSTOM", fields: ["bad id"], html: "" },
      { kind: "CUSTOM", fields: Array(25).fill("x"), html: "" },
    ]) {
      expect(readCanvas(bad)).toBeUndefined();
      expect(
        normalizeViewConfig({ canvas: bad, description: "Visible" }),
      ).toEqual({ description: "Visible" });
    }
  });
  it("sanitizes physical dimensions, display text and arbitrary input keys", () => {
    const clean = readCanvas({
      kind: "DASHBOARD",
      rows: [
        {
          height: 4,
          items: [
            {
              id: "foo",
              kind: "CHART",
              width: -3,
              search: "a".repeat(222),
              title: "a\0b",
              css: "bad",
            },
          ],
        },
      ],
    });
    expect(clean).toEqual(
      dashboard({
        height: 148,
        items: [
          {
            id: "foo",
            kind: "CHART",
            width: 1,
            search: "a".repeat(200),
            title: "ab",
          },
        ],
      }),
    );
  });
});

describe("widget placement", () => {
  const original = [row("a", "b", "c"), row("d")];
  it("moves before and after targets without mutating the undo snapshot", () => {
    expect(names(placeWidget(original, "a", { row: 0, column: 3 }))).toBe(
      "bca|d",
    );
    expect(names(placeWidget(original, "c", { row: 0, column: 0 }))).toBe(
      "cab|d",
    );
    expect(names(placeWidget(original, "d", { row: 0, column: 1 }))).toBe(
      "adbc",
    );
    expect(names(placeWidget(original, "c", { row: 1 }))).toBe("ab|c|d");
    expect(names(placeWidget(original, "b", { row: 2 }))).toBe("ac|d|b");
    expect(names(placeWidget(original, item("e"), { row: 0 }))).toBe("e|abc|d");
    expect(names(original)).toBe("abc|d");
  });
  it("keeps capacity, ids, and existing widgets intact for all destination slots", () => {
    const full = [
      row("a", "b", "c", "d"),
      row("e", "f", "g", "h"),
      row("i", "j", "k", "l"),
    ];
    expect(placeWidget(full, item("new"), { row: 2 })).toBe(full);
    expect(placeWidget(full, "a", { row: 1, column: 0 })).toBe(full);
    expect(placeWidget(original, item("a"), { row: 2 })).toBe(original);
    expect(placeWidget(original, "a", { row: -1 })).toBe(original);
    expect(placeWidget(original, "missing", { row: 0 })).toBe(original);
    for (const key of "abcdefghijkl")
      for (let r = 0; r <= full.length; r++)
        for (const column of [undefined, 0, 1, 2, 3, 4]) {
          const next = placeWidget(full, key, { row: r, column });
          expect(
            next
              .flatMap((t) => t.items.map((w) => w.id))
              .sort()
              .join(""),
          ).toBe("abcdefghijkl");
          expect(
            next.every((t) => t.items.length >= 1 && t.items.length <= 4),
          ).toBe(true);
        }
  });
  it("resizes only neighbors and keeps the pair readable", () => {
    const base = row("a", "b", "c", "d");
    const change = resizeRow(base, 1, 1);
    expect(change.items.map((w) => w.width)).toEqual([250, 380, 120, 250]);
    expect(resizeRow(change, 1, -0.13).items.map((w) => w.width)).toEqual([
      250, 250, 250, 250,
    ]);
    expect(resizeRow(base, 3, 0.2)).toBe(base);
    expect(resizeRow(base, 0, NaN)).toBe(base);
    expect(base.items[1].width).toBe(50);
  });
});

describe("custom HTML data projection", () => {
  const props = [
    { id: "name", name: "Name", type: "TEXT", config: { primary: true } },
    { id: "x", name: "</script>", type: "NUMBER", config: null },
    { id: "other", name: "Secret", type: "TEXT", config: null },
  ];
  const title = "</script><img src=x>\u2028";
  const input = {
    id: "private-id",
    title,
    icon: null,
    propertyValues: [
      { propertyId: "x", value: { number: 0 } },
      { propertyId: "other", value: { text: "private-value" } },
    ],
  };
  const cfg = {
    kind: "CUSTOM" as const,
    html: "<h1>Hello</h1>",
    fields: ["name", "deleted", "x"],
  };
  it("exposes only title and requested display values without opening a second script", () => {
    const { source, shown } = customSource(cfg, [input], props, true);
    expect(shown).toBe(1);
    expect(source).not.toMatch(/private|Secret|<img|deleted/);
    expect(source.match(/<\/script>/g)).toHaveLength(1);
    expect(source).toContain('"values":["0"]');
    expect(source).toContain("\\u003c/script>");
    expect(source).toContain("\\u2028");
  });
  it("never cuts off executable source to fit a large record", () => {
    const result = customSource(
      cfg,
      [input, { ...input, title: "x".repeat(MAX_SOURCE) }],
      props,
      false,
    );
    expect(result.shown).toBe(1);
    expect(result.source.length).toBeLessThanOrEqual(MAX_SOURCE);
    expect(result.source.endsWith("</script>" + cfg.html)).toBe(true);
  });
});
