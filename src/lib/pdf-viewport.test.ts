import { describe, expect, it } from "vitest";
import { isUploadedPdf, pdfPageNumber, pdfViewport } from "./pdf-viewport";

describe("desktop PDF preview", () => {
  it("only fetches a local, named PDF attachment", () => {
    expect(isUploadedPdf("/api/files/ws-id/Paper.2_14.PDF")).toBe(true);
    for (const path of [
      "https://example.com/pdf",
      "//example.com/api/files/ws/x.pdf",
      "/api/files/ws/../a.pdf",
      "/api/files/ws/%2e%2e%2fx.pdf",
      "/api/files/ws/thing.html",
      "/api/files/ws/file.pdf?url=test",
    ])
      expect(isUploadedPdf(path)).toBe(false);
  });

  it("fits the shorter side and caps the backing store at high zoom", () => {
    const stage = { width: 700, height: 510 };
    const portrait = pdfViewport({ width: 400, height: 600 }, stage, 1, 2)!;
    expect(portrait).toMatchObject({
      width: 340,
      height: 510,
      canvasWidth: 680,
      canvasHeight: 1020,
    });
    const wide = pdfViewport({ width: 1000, height: 300 }, stage, 1, 1)!;
    expect(wide.width).toBe(700);
    const large = pdfViewport(
      { width: 8192, height: 8192 },
      { width: 3024, height: 1964 },
      4,
      3,
    )!;
    expect(large.canvasWidth * large.canvasHeight).toBeLessThanOrEqual(
      8_000_000,
    );
    expect(large.width).toBe(7856);
    expect(
      pdfViewport({ width: Number.NaN, height: 99 }, stage, 1, 1),
    ).toBeNull();
    expect(pdfViewport({ width: 0, height: 50 }, stage, 1, 1)).toBeNull();
  });

  it("keeps jumps to an existing page", () => {
    expect(pdfPageNumber(" 001 ", 30)).toBe(1);
    expect(pdfPageNumber("220", 30)).toBe(30);
    for (const text of ["", "-2", "NaN", "1e3", "2.7"])
      expect(pdfPageNumber(text, 8)).toBeNull();
  });
});
