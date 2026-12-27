import { describe, expect, it } from "vitest";
import { defaultFindDisplay, findDisplayPrefs, searchPreviewLines, visitPeriod } from "./search-preview";

describe("desktop finder", () => {
  it("uses local calendar boundaries across midnight and the new year", () => {
    const now = new Date(2026, 0, 3, 0, 1);
    const classify = (days: number) => visitPeriod(new Date(2026, 0, 3 - days, 23, 59).getTime(), now);
    expect([0, 1, 6, 7, 29, 30].map(classify)).toEqual(["Today","Yesterday","Past week","Past 30 days","Past 30 days","Older"]);
    expect(visitPeriod(0, now)).toBe("Suggested");
  });
  it("tolerates older or corrupt display preferences", () => {
    expect(findDisplayPrefs("{")).toEqual(defaultFindDisplay);
    expect(findDisplayPrefs('{"recent":false,"preview":"false","extra":true}')).toEqual({ ...defaultFindDisplay, recent: false });
  });
  it("keeps visible excerpts without exposing file references or formatted embed source", () => {
    const paragraph = { type: "paragraph", content: [{ type: "text", text: "Notes", marks: [{ type: "link", attrs: { href: "private" } }] }] };
    expect(searchPreviewLines({ type: "doc", content: [
      { type: "heading", content: [{ type: "text", text: "Lab" }] },
      { type: "bulletList", content: [{ type: "listItem", content: [paragraph] }] },
      { type: "embed", attrs: { html: "private", url: "private" } },
      { type: "image", attrs: { src: "private" } },
    ] })).toEqual([{ kind: "heading", text: "Lab" }, { kind: "bullet", text: "Notes" },
      { kind: "attachment", text: "Embed" }, { kind: "attachment", text: "Image" }]);
  });
  it("previews local block types without reading the linked page or interactive source", () => {
    const content = ["table", "linkedDatabase", "interactiveVisual", "meetingNotes", "bookmark"]
      .map(type => ({ type, attrs: { id: "hidden", source: "hidden" } }));
    expect(searchPreviewLines({ type: "doc", content }).map(line => line.text))
      .toEqual(["Table", "Database", "Interactive block", "Meeting notes", "Bookmark"]);
  });
  it("bounds large pages", () => {
    const doc = { type: "doc", content: Array.from({length: 1000}, () => ({ type: "paragraph", content: [{ type: "text", text: "x".repeat(600) }] })) };
    expect(searchPreviewLines(doc).map(p => p.text).join("")).toHaveLength(1600);
    expect(searchPreviewLines(null)).toEqual([]);
  });
});

describe("child page cards", () => {
  it("keeps ordering, delegates page titles to the scoped tree and never copies embed source", () => {
    const link = { type: "mention", attrs: { type: "page", id: "lesson-1", label: "stale title" } };
    const doc = { type: "doc", content: [
      { type: "paragraph", content: [link] },
      { type: "paragraph", content: [{ type: "text", text: "See " }, link] },
      { type: "htmlEmbed", attrs: { html: "hidden" } },
      { type: "paragraph", content: [{ type: "text", text: "Area " }, { type: "inlineMath", attrs: { latex: "a^2" } }] },
      { type: "paragraph", content: [{ type: "text", text: "Past the fold" }] },
    ] };
    expect(searchPreviewLines(doc, "page")).toEqual([
      { kind: "text", text: "", pageId: "lesson-1" },
      { kind: "text", text: "See" },
      { kind: "attachment", text: "Embed" },
      { kind: "text", text: "Area \uFFFC", equations: ["a^2"] },
    ]);
    expect(JSON.stringify(searchPreviewLines(doc))).not.toContain("lesson-1");
  });
  it("caps the number of math expressions and the length of a card", () => {
    const atom = { type: "inlineMath", attrs: { latex: "1" } };
    const text = { type: "text", text: "A".repeat(400) };
    const doc = { type: "doc", content: [
      { type: "paragraph", content: Array(80).fill(atom) },
      ...Array(100).fill({ type: "paragraph", content: [text] }),
    ] };
    const result = searchPreviewLines(doc, "page");
    expect(result[0].equations).toHaveLength(12);
    expect(result.length).toBeLessThanOrEqual(4);
    expect(JSON.stringify(result).length).toBeLessThan(1100);
  });
});
