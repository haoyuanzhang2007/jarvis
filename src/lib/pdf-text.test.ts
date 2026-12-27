import { describe, it, expect } from "vitest";
import {
  pdfPageText,
  pdfRunBox,
  pdfSegments,
  pdfQuote,
  type PdfRun,
} from "./pdf-text";

const glyphs = (str: string, hasEOL = false): PdfRun["item"] => ({
  str,
  dir: "ltr",
  fontName: "F1",
  width: 25,
  height: 10,
  hasEOL,
  transform: [10, 0, 0, 10, 30, 40],
});
const styles = {
  F1: { ascent: 0.8, descent: -0.2, fontFamily: "serif", vertical: false },
};
const page = pdfPageText({
  items: [glyphs("📃笔"), glyphs("记", true), glyphs("example")],
  styles,
});
describe("PDF text", () => {
  it("keeps CJK runs adjacent and indexes line separators in UTF-16", () => {
    expect(page.text).toBe("📃笔记\nexample");
    expect(page.runs.map((r) => r.start)).toEqual([0, 3, 5]);
    const hit = { start: 2, end: 4, blockId: "1", snippet: "笔记" };
    expect(pdfSegments(page.runs, [hit], hit)).toEqual([
      [{ from: 2, to: 3, current: true }],
      [{ from: 0, to: 1, current: true }],
      [],
    ]);
  });
  it("maps the baseline once, independent of canvas density", () => {
    const upright = pdfRunBox(page.runs[0], [1, 0, 0, -1, 0, 100], () => 50);
    expect(upright).toMatchObject({
      left: 30,
      top: 52,
      family: "serif",
      scaleX: 0.5,
      scaleY: 0.1,
    });
    const rotated = pdfRunBox(page.runs[0], [0, 2, 2, 0, 0, 0], () => 50)!;
    expect(rotated.left).toBeCloseTo(96);
    expect(rotated.top).toBeCloseTo(60);
    expect(rotated.angle).toBeCloseTo(Math.PI / 2);
    expect(rotated.scaleX).toBe(1);
  });
  it("skips malformed geometry and bounds text layer work", () => {
    expect(pdfRunBox(page.runs[0], [], () => 1)).toBeNull();
    expect(pdfRunBox(page.runs[0], [1, 0, 0, -1, 0, 100], () => 0)).toBeNull();
    const long = pdfPageText({
      items: [glyphs("first"), glyphs("a".repeat(200001))],
      styles,
    });
    expect(long).toMatchObject({ text: "first", partial: true });
  });
  it("uses the actual file and page, quotes every line, and bounds chat drafts", () => {
    expect(pdfQuote("report.pdf", 3, "a\nb", false)).toBe(
      "Explain this passage from report.pdf, page 3.\n\n> a\n> b",
    );
    expect(pdfQuote("笔记\n.pdf", 4, "词句", true)).toContain(
      "笔记 .pdf，第 4 页",
    );
    const draft = pdfQuote("a", 1, "🚀".repeat(3400), false);
    expect(draft.endsWith("🚀…")).toBe(true);
    expect(draft.length).toBeLessThan(6100);
  });
});
