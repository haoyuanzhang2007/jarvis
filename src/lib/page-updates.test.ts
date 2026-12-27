import { it, expect } from "vitest";
import { pageUpdate, recentEdits, updateWindow } from "./page-updates";
import type { HistoryEntry } from "./revision-preview";

it("summarizes insertions and deletions in bounded display text without live program sources", () => {
  const entry: HistoryEntry = {
    id: null,
    title: "C",
    label: null,
    kind: "person",
    author: "Lin",
    createdAt: "2026-06-12",
    previousId: "a",
    summary: null,
  };
  const contents = Array.from({ length: 12 }, (_, i) => ({
    type: "paragraph",
    attrs: { id: String(i) },
    content: [{ type: "text", text: "X".repeat(345) }],
  }));
  const result = pageUpdate(
    entry,
    { title: "B", content: { content: [] } },
    {
      title: "C",
      content: {
        content: [
          {
            type: "interactiveVisual",
            attrs: { kind: "html", source: "<script>PRIVATE</script>" },
          },
          ...contents,
        ],
      },
    },
  );
  expect(result.changes[0]).toMatchObject({
    block: "title",
    before: "B",
    after: "C",
  });
  expect(result.changes).toHaveLength(5);
  expect(result.changes.at(-1)?.after).toHaveLength(200);
  expect(result.remaining).toBe(9);
  expect(JSON.stringify(result)).not.toContain("PRIVATE");
});
it("counts an edit once across bookmark copies without merging different edits", () => {
  const original: HistoryEntry = {
    id: "a",
    title: "A",
    label: null,
    kind: "original",
    author: "Lin",
    createdAt: "2026-06-12",
    previousId: null,
    summary: null,
  };
  const snapshot = {
    ...original,
    id: "b",
    previousId: "a",
    kind: "person" as const,
  };
  const live = { ...snapshot, id: null, previousId: "b" };
  expect(
    recentEdits([
      live,
      { ...live, id: "bookmark", label: "saved" },
      { ...live, id: "copy" },
      snapshot,
      original,
    ]),
  ).toEqual([live, snapshot, original]);
});

const author: HistoryEntry = {
  id: null,
  title: "Course information",
  label: null,
  kind: "person",
  author: "Lin",
  createdAt: "2026-08-31",
  previousId: "v1",
  summary: null,
};
const sheet = (rows: string[][]) => ({
  title: author.title,
  content: {
    type: "doc",
    content: [
      {
        type: "table",
        content: rows.map((row) => ({
          type: "tableRow",
          content: row.map((cell) => ({
            type: "tableCell",
            content: cell.split("\n").map((text) => ({
              type: "paragraph",
              content: [{ type: "text", text }],
            })),
          })),
        })),
      },
    ],
  },
});

it("keeps actual cells and line breaks in update previews and counts omitted rows", () => {
  const row = ["Course   │   title", "AI\nand Ethics"];
  const update = pageUpdate(
    author,
    { title: "", content: null },
    sheet([
      row,
      ...Array.from({ length: 123 }, () => ["Duration", "13 weeks"]),
    ]),
  );
  expect(update.changes).toHaveLength(5);
  expect(update.changes[0]).toMatchObject({
    block: "title",
    after: author.title,
  });
  expect(update.changes[1]).toMatchObject({
    block: "tableRow",
    kind: "added",
    after: row,
  });
  expect(update.remaining).toBe(120);
});
it("shows just the changed and removed rows, with bounded columns and cell text", () => {
  const head = ["Name", "Value"];
  const row = ["A", "B", "C", "D", "hidden", "E"];
  const before = sheet([head, ["one", "two"], row]);
  const next = sheet([head, ["one", "G".repeat(300)]]);
  const update = pageUpdate(author, before, next);
  expect(update.changes).toHaveLength(2);
  expect(update.changes[0]).toMatchObject({
    block: "tableRow",
    before: ["one", "two"],
    after: ["one", "G".repeat(79) + "…"],
  });
  expect(update.changes[1]).toMatchObject({
    kind: "removed",
    before: ["A", "B", "C", "D", "…"],
  });
  expect(JSON.stringify(update)).not.toContain("hidden");
  expect(update.remaining).toBe(0);
});
it("includes late edits after a long unchanged prefix", () => {
  const content = Array.from({ length: 690 }, (_, i) => ({
    type: "paragraph",
    attrs: { id: "s" + i },
    content: [{ type: "text", text: "q".repeat(1024) }],
  }));
  const before = { title: "Notes", content: { content } };
  const after = {
    title: "Notes",
    content: {
      content: [
        ...content,
        { type: "paragraph", content: [{ type: "text", text: "Latest edit" }] },
      ],
    },
  };
  expect(pageUpdate(author, before, after).changes).toEqual([
    { kind: "added", block: "paragraph", after: "Latest edit" },
  ]);
});

it("expands this exact snapshot only and rejects stale or malformed offsets", () => {
  const old = { ...author, id: "v1", previousId: null };
  const rows = [author, old];
  const cursor = {
    id: null,
    previousId: "v1",
    createdAt: author.createdAt,
    offset: 5,
  };
  expect(updateWindow(rows)).toEqual({ entries: rows, offset: 0 });
  expect(updateWindow(rows, cursor)).toEqual({ entries: [author], offset: 5 });
  for (const bad of [
    { offset: 1 },
    { offset: -1 },
    { offset: 2.5 },
    { offset: NaN },
    { id: "v2" },
    { previousId: "other" },
    { createdAt: "changed" },
  ])
    expect(updateWindow(rows, { ...cursor, ...bad })).toBeNull();
});
it("expands in order without dropping or repeating cells across batches", () => {
  const after = sheet(
    Array.from({ length: 408 }, (_, i) => ["row", String(i)]),
  );
  const before = { title: "", content: null };
  const start = pageUpdate(author, before, after);
  let offset = start.changes.length;
  const seen = [...start.changes];
  while (offset < 409) {
    const page = pageUpdate(author, before, after, offset);
    expect(page.changes.length).toBeLessThanOrEqual(160);
    expect(page.changes.length).toBeGreaterThan(0);
    seen.push(...page.changes);
    offset = seen.length;
    expect(page.remaining).toBe(409 - offset);
  }
  expect(seen.slice(1).map((c) => c.after)).toEqual(
    Array.from({ length: 408 }, (_, i) => ["row", String(i)]),
  );
});
