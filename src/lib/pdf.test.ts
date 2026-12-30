import { describe, expect, it } from "vitest";
import { docToPdf } from "./pdf";
import { extractText, getDocumentProxy } from "unpdf";

/**
 * `docToPdf` is the only PDF path that touches pdfkit. The print-plan suite
 * covers pagination and asset planning; this pins the renderer contract that
 * every export route depends on: a Buffer starting with `%PDF`, including for
 * text the base-14 fonts cannot encode. Verify the actual text, since a valid
 * file may still silently drop CJK characters or an entire block.
 */
describe("docToPdf", () => {
  it("renders an ordinary document to a PDF buffer", async () => {
    const buffer = await docToPdf("Weekly notes", {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Ship the export path." }],
        },
      ],
    });
    expect(buffer.subarray(0, 4).toString()).toBe("%PDF");
    expect(buffer.length).toBeGreaterThan(500);
  });

  it("does not throw on accented, Cyrillic or CJK text", async () => {
    const buffer = await docToPdf("Café — Привет", {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Café déjà vu — Привет — 日本語 — 中文" },
          ],
        },
      ],
    });
    expect(buffer.subarray(0, 4).toString()).toBe("%PDF");
  });
});

it("round-trips mixed CJK notes, display math and attachment labels through a real PDF parser", async () => {
  const sentence = "已读 中文 日本語 한글 Café Привет";
  const data = await docToPdf("月球旅馆", {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: sentence }] },
      { type: "blockMath", attrs: { latex: "\\int_0^1 x^2" } },
      { type: "image", attrs: { name: "往返附件.txt", src: "/api/files/id/a.txt", mediaType: "file" } },
    ],
  });
  const pdf = await getDocumentProxy(new Uint8Array(data), { useSystemFonts: false, disableFontFace: true });
  try {
    const text = (await extractText(pdf, { mergePages: true })).text.replace(/\s+/g, "");
    for (const expected of ["月球旅馆", sentence, "\\int_0^1 x^2", "往返附件.txt"]) {
      expect(text).toContain(expected.replace(/\s+/g, ""));
    }
  } finally {
    await pdf.loadingTask.destroy();
  }
});
