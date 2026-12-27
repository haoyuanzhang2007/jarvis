import { describe, it, expect } from "vitest";
import { meetingFocus, readMeeting } from "./meeting";
import type { Segment } from "@/lib/meeting-notes";

const row = (id: string, transcript: Segment[], notes = "", summary = "") => ({
  type: "meetingNotes",
  attrs: { id, notes, summary, transcript },
});
const page = (...content: unknown[]) => ({
  id: "a",
  title: "Minutes",
  content: { type: "doc", content },
});
const line = (text: string, speaker = "Min", at = 11) => ({
  at,
  speaker,
  text,
});
const sample = page(
  row("one", [line("first")]),
  row("two", [line("last", "Max", 89)], "private notes", "review"),
);
const read = (data: ReturnType<typeof page>, args: Record<string, unknown>) =>
  readMeeting(data, args) as {
    entries?: {
      source: number;
      text: string;
      speaker: string;
      time: string;
      charOffset?: number;
    }[];
    items?: { blockId: string; snippet: string }[];
    text?: string;
    nextOffset: number | null;
    continueWith?: Record<string, unknown>;
  };
describe("meeting context and transcript continuation", () => {
  it("focuses a specific meeting without placing the transcript, notes or summary in the initial context", () => {
    const focus = meetingFocus(sample, "two");
    expect(focus).toEqual({
      pageId: "a",
      blockId: "two",
      duration: "01:29",
      segments: 1,
      hasNotes: true,
      hasSummary: true,
    });
    expect(read(sample, {}).items?.map((e) => e.blockId)).toEqual([
      "one",
      "two",
    ]);
    expect(read(sample, { blockId: "two" }).entries).toEqual([
      { source: 1, seconds: 89, time: "01:29", speaker: "Max", text: "last" },
    ]);
    expect(read(sample, { blockId: "two", section: "notes" }).text).toBe(
      "private notes",
    );
    expect(read(sample, { blockId: "two", section: "summary" }).text).toBe(
      "review",
    );
    expect(() => read(sample, { section: "transcript" })).toThrow(
      /more than one/i,
    );
    expect(() => meetingFocus(sample, "unknown")).toThrow(/moved or removed/);
  });
  it("uses the nested editor id without selecting a different meeting", () => {
    const data = page({
      type: "callout",
      attrs: { id: "important" },
      content: [row("nested", [line("notes here")])],
    });
    const focus = meetingFocus(data, "nested");
    expect(focus.blockId).toMatch(/^child:0.0:/);
    expect(read(data, { blockId: focus.blockId }).entries?.[0].text).toBe(
      "notes here",
    );
    expect(() => meetingFocus(page(row("a", []), row("a", [])), "a")).toThrow(
      /more than one/i,
    );
  });
  it("keeps source numbers when searching transcript text and speakers", () => {
    const data = page(
      row(
        "m",
        Array.from({ length: 2500 }, (_, i) =>
          line(i % 3 ? "item " + i : "field report", i % 2 ? "Ada" : "MIN", i),
        ),
      ),
    );
    for (const [query, select] of [
      ["min", (i: number) => i % 2 === 0],
      ["FIELD", (i: number) => i % 3 === 0],
    ] as const) {
      const numbers: number[] = [];
      let args: Record<string, unknown> | undefined = { blockId: "m", query };
      while (args) {
        const result = read(data, args);
        expect(JSON.stringify(result).length).toBeLessThan(32000);
        numbers.push(...result.entries!.map((e) => e.source));
        args = result.continueWith;
      }
      expect(numbers).toEqual(
        Array.from({ length: 2500 }, (_, i) => i)
          .filter(select)
          .map((i) => i + 1),
      );
    }
  });
  it("joins one very long utterance or notes without gaps, replacements or oversized tool results", () => {
    for (const section of ["transcript", "notes", "summary"]) {
      const text = '字😀"\n\\'.repeat(section === "transcript" ? 26000 : 3900);
      const data = page(row("m", [line(text)], text, text));
      let out = "";
      let args: Record<string, unknown> | undefined = { section, blockId: "m" };
      let calls = 0;
      while (args) {
        const result = read(data, args);
        expect(JSON.stringify(result).length).toBeLessThan(32000);
        const part = result.text ?? result.entries![0].text;
        expect(part).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
        out += part;
        args = result.continueWith;
        expect(++calls).toBeLessThan(40);
      }
      expect(out).toBe(text);
    }
  });
  it("rejects invalid offsets and a continuation after a concurrent transcript edit", () => {
    const input = row("m", [line("😀".repeat(16000))]);
    const before = read(page(input), { blockId: "m" });
    expect(before.continueWith).toBeDefined();
    expect(() =>
      read(page(input), { ...before.continueWith, charOffset: 1 }),
    ).toThrow(/continuation/);
    expect(() =>
      read(page(input), { ...before.continueWith, offset: 9 }),
    ).toThrow(/continuation/);
    expect(() => read(page(input), { blockId: "m", offset: 1 })).toThrow(
      /meeting changed/,
    );
    expect(() =>
      read(page(row("m", [line("changed")])), before.continueWith!),
    ).toThrow(/meeting changed/);
    expect(() => read(page(input), { section: "summary", query: "x" })).toThrow(
      /transcript/,
    );
  });
});
