import { describe, expect, it } from "vitest";
import { isEmptyPageDocument } from "./empty-page";

describe("empty page actions", () => {
  it("allows a new page and a single cleared paragraph", () => {
    for (const content of [null, { type: "doc" }, { type: "doc", content: [] },
      { type: "doc", content: [{ type: "paragraph", attrs: { id: "b1" } }] },
      { type: "doc", content: [{ type: "paragraph", content: [] }] }]) {
      expect(isEmptyPageDocument(content)).toBe(true);
    }
  });
  it("preserves structured content with an empty text projection", () => {
    for (const type of ["table", "image", "heading", "pageEmbed", "mention", "askAi", "hardBreak"]) {
      expect(isEmptyPageDocument({ type: "doc", content: [{ type }] })).toBe(false);
    }
    expect(isEmptyPageDocument({ type: "doc", content: [{ type: "paragraph", content: [{ type: "mention" }] }] })).toBe(false);
    expect(isEmptyPageDocument({ type: "doc", content: [{ type: "paragraph" }, { type: "paragraph" }] })).toBe(false);
  });
  it("rejects malformed input", () => {
    for (const content of [undefined, false, "", {}, [], { type: "doc", content: 123 }, { type: "doc", content: [null] }]) {
      expect(isEmptyPageDocument(content)).toBe(false);
    }
  });
});
