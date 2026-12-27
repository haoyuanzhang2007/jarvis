import { expect, it } from "vitest";
import { revisionPreview } from "./revision-preview";
import { applyDiff } from "./text-diff";
import type { RichNode } from "./blocks";

const p = (id: string, text: string): RichNode => ({
  type: "paragraph",
  attrs: { id },
  content: [{ type: "text", text }],
});
const doc = (...content: RichNode[]) => ({
  title: "🪻",
  content: { type: "doc", content },
});

it("keeps whole word substitutions and mixed text selectable", () => {
  const result = revisionPreview(
    doc(p("a", "花期 May 💡")),
    doc(p("a", "花期 July 🌺")),
  );
  expect(result.blocks[0].pieces).toEqual(
    expect.arrayContaining([
      { op: "delete", text: "May" },
      { op: "insert", text: "July" },
    ]),
  );
  expect(applyDiff("花期 May 💡", result.blocks[0].pieces)).toBe(
    "花期 July 🌺",
  );
});

it("distinguishes movement from edits, placing removals near the old location", () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => p(id, id));
  const result = revisionPreview(doc(a, b, c, d), doc(c, p("a", "A"), d));
  expect(result.blocks.map((item) => item.kind)).toContain("removed");
  expect(
    result.blocks.flatMap((item) => (item.from ? [item.from] : [])),
  ).toHaveLength(1);
  expect(result.blocks.find((item) => item.id === "id:a")?.kind).toBe(
    "changed",
  );
  expect(result.blocks.findIndex((item) => item.id === "id:b")).toBeLessThan(
    result.blocks.findIndex((item) => item.id === "id:d"),
  );
});

it("reports toggles and nested formatting even without plain-text changes", () => {
  const before = p("a", "Fruit");
  const after = p("a", "Fruit");
  after.content![0].marks = [{ type: "bold" }];
  const tasks = (checked: boolean): RichNode => ({
    type: "taskList",
    attrs: { id: "list" },
    content: [
      { type: "taskItem", attrs: { checked }, content: [p("item", "Read")] },
    ],
  });
  const result = revisionPreview(
    doc(before, tasks(false)),
    doc(after, tasks(true)),
  );
  expect(result.modified).toBe(2);
  expect(result.blocks[0].styles).toEqual([
    { start: 0, end: 5, marks: ["bold"] },
  ]);
  expect(applyDiff("☐ Read", result.blocks[1].pieces)).toBe("☑ Read");
});

it("never serializes the old script, storage URL or inline post data", () => {
  const html = {
    type: "interactiveVisual",
    attrs: {
      kind: "html",
      id: "a",
      title: "Progress",
      state: { "control:rate": 5 },
      source: "<script>secret()</script>",
    },
  };
  const image = {
    type: "image",
    attrs: { id: "b", alt: "Flower", src: "https://private.invalid/test.jpg" },
  };
  const result = revisionPreview(null, doc(html, image));
  const serialized = JSON.stringify(result);
  expect(serialized).not.toMatch(/private\.invalid|secret|<script>|control:/);
  expect(serialized).toContain("rate = 5");
  expect(serialized).toContain("Flower");
  expect(result.modified).toBe(0);
});

it("bounds work on long replacements and avoids splitting surrogate pairs", () => {
  const a = "🍒" + "1".repeat(25000) + "🙂",
    b = "🍒" + "2".repeat(24500) + "😌";
  const result = revisionPreview(doc(p("cherry", a)), doc(p("cherry", b)));
  expect(result.blocks[0].pieces.length).toBeLessThanOrEqual(4);
  expect(applyDiff(a, result.blocks[0].pieces)).toEqual(b);
  expect(
    revisionPreview(null, doc(p("big", "a".repeat(200_000)))).omitted,
  ).toBe(true);
});

it("does not discard repeated or absent block ids", () => {
  const result = revisionPreview(
    null,
    doc(p("same", "1"), p("same", "2"), p("", "3")),
  );
  expect(result.blocks.map((row) => row.pieces[0].text)).toEqual([
    "1",
    "2",
    "3",
  ]);
});

it("ignores null layout defaults materialized by a round-trip through the editor", () => {
  const before = p("a", "Shared heading");
  const after = {
    ...before,
    attrs: { id: "a", blockColor: null, toggleHeading: null, textAlign: null },
  };
  expect(revisionPreview(doc(before), doc(after)).modified).toBe(0);
  const styled = { ...after, attrs: { ...after.attrs, blockColor: "blue" } };
  expect(revisionPreview(doc(before), doc(styled)).modified).toBe(1);
});

it("projects historical cells as inert text and compares them individually", () => {
  const table = (value: string, extra: boolean): RichNode => ({
    type: "table",
    attrs: { id: "tab" },
    content: [
      {
        type: "tableRow",
        content: [
          {
            type: "tableHeader",
            attrs: { colspan: 2 },
            content: [p("h", "Course")],
          },
          {
            type: "tableCell",
            content: [
              p("n", value),
              {
                type: "interactiveVisual",
                attrs: { kind: "html", source: "<script>STALE</script>" },
              },
            ],
          },
          ...(extra ? [{ type: "tableCell", content: [p("e", "old")] }] : []),
        ],
      },
    ],
  });
  const older = doc(table("one", true));
  const current = doc(table("two", false));
  const grid = revisionPreview(older, current).blocks[0].table!;
  expect(grid[0][0]).toMatchObject({ header: true, colSpan: 2 });
  expect(grid[0][1].pieces).toContainEqual({ op: "delete", text: "one" });
  expect(grid[0][1].pieces).toContainEqual({ op: "insert", text: "two" });
  expect(grid[0][2]).toMatchObject({
    removed: true,
    pieces: [{ op: "delete", text: "old" }],
  });
  expect(JSON.stringify(grid)).not.toContain("STALE");
  expect(
    revisionPreview(null, current).blocks[0].table?.[0][0].pieces[0].op,
  ).toBe("equal");
  expect(revisionPreview(current, doc()).blocks[0].table?.[0][1].removed).toBe(
    true,
  );
});

it("falls back to the plain text diff for very large historical grids", () => {
  const row = {
    type: "tableRow",
    content: [{ type: "tableCell", content: [p("in", "cell")] }],
  };
  const huge = doc({
    type: "table",
    content: Array.from({ length: 2010 }, () => row),
  });
  const result = revisionPreview(null, huge).blocks[0];
  expect(result.table).toBeUndefined();
  expect(result.pieces[0].text).toContain("cell");
});
