import { describe, expect, it } from "vitest";
import type { HistoryEntry } from "./revision-preview";
import { revisionPreview } from "./revision-preview";
import {
  groupRevisions,
  groupOf,
  revisionChangeLabel,
  revisionChanges,
} from "./revision-navigation";

const entry = (
  id: string | null,
  age: number,
  extra: Partial<HistoryEntry> = {},
): HistoryEntry => ({
  id,
  title: "Lecture",
  author: "Lin",
  summary: null,
  kind: "person",
  previousId: "old-" + id,
  createdAt: new Date(1_800_000_000_000 - age * 1000).toISOString(),
  label: null,
  ...extra,
});

describe("version sidebar", () => {
  it("selects a bounded window measured from the latest edit, keeping the correct before-image", () => {
    const rows = [
      entry(null, 0),
      entry("a", 59),
      entry("b", 60),
      entry("c", 900),
    ];
    const one = groupRevisions(rows, 1);
    expect(one.map((g) => g.first.id)).toEqual([null, "b", "c"]);
    expect(groupOf(one, "a")?.end).toBe("old-a");
    expect(groupOf(one, null)?.first.id).toBeNull();
    expect(groupRevisions(rows, 15).map((g) => g.end)).toEqual([
      "old-b",
      "old-c",
    ]);
    expect(groupRevisions(rows, 60)[0].children).toEqual(rows.slice(1));
  });
  it("keeps distinct agents, tasks and named versions individually accessible", () => {
    const rows = [
      entry(null, 0),
      entry("a", 1, { label: "First" }),
      entry("b", 2),
      entry("c", 3, { author: "Mira" }),
      entry("d", 4, { kind: "restore" }),
      entry("e", 5, { kind: "agent", threadId: "x" }),
      entry("f", 6, { kind: "agent", threadId: "y" }),
      entry("g", 7, { kind: "agent", threadId: "y", model: "Light" }),
    ];
    expect(groupRevisions(rows, 60)).toHaveLength(rows.length);
    expect(groupRevisions(rows, "bookmarks").map((g) => g.first.id)).toEqual([
      "a",
    ]);
    expect(groupOf(groupRevisions(rows, "bookmarks"), null)).toBeUndefined();
  });
  it("addresses actual changed blocks after unchanged and deleted text, including a changed title", () => {
    const line = (id: string, text: string) => ({
      type: "paragraph",
      attrs: { id },
      content: [{ type: "text", text }],
    });
    const content = { content: [line("one", "A"), line("two", "B")] };
    const doc = revisionPreview(
      { title: "A", content },
      {
        title: "B",
        content: { content: [line("one", "A"), line("three", "C")] },
      },
    );
    expect(revisionChanges(doc)).toEqual([-1, 1, 2]);
    expect(
      revisionChanges(doc).map((i) => revisionChangeLabel(doc, i, false)),
    ).toEqual([
      "edited the page title",
      "added a text block",
      "deleted a text block",
    ]);
    expect(
      revisionChanges(revisionPreview(null, { title: "A", content })),
    ).toEqual([]);
    expect(revisionChanges(undefined)).toEqual([]);
  });
});
