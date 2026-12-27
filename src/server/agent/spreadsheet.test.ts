import JSZip from "jszip";
import { expect, it } from "vitest";
import { workbook } from "./spreadsheet";

it("keeps a non-BMP character across a worksheet XML encoding boundary", async () => {
  async function sheet(value: string) {
    const zip = await JSZip.loadAsync(
      await workbook({ headers: ["Field"], rows: [[value]] }),
    );
    return zip.file("xl/worksheets/sheet1.xml")!.async("string");
  }
  const initial = "MARKER-" + "a".repeat(200);
  const offset = (await sheet(initial)).indexOf(initial);
  expect(offset).toBeGreaterThan(0);
  // Use the same capped column width for the probe and the actual sheet.
  const cell = "b".repeat(16383 - offset) + "🌊" + "c".repeat(16382) + "𠮷";
  const xml = await sheet(cell);
  expect(xml.includes(cell)).toBe(true);
  expect(xml.includes("\uFFFD")).toBe(false);
});
