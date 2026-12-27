import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { makeDownload } from "./exports";
import { patchOffice } from "./office-package";
import { extractAttachment } from "./reader";
import {
  sheetUpdates,
  readCells,
  verifyExcel,
  changeDelimited,
  checkDelimitedChange,
  excelSheet,
} from "./sheet-cells";

const slides = "## First\n\nBlue orchid\n\n## Second\n\nWhite orchid";
const table =
  "| City | Amount |\n|---|---:|\n| Guangzhou | 10 |\n| Beijing | 12 |";
describe("Editing only the intended Office content", () => {
  it("preserves styles, entities, other occurrences and embedded assets in Word", async () => {
    const doc = await makeDownload({
      filename: "Notes.docx",
      content: "# Annual review\n\nThis is **Orchid**. Hello.",
    });
    const { data, extracted } = await patchOffice(doc.name, doc.bytes, {
      find: "Orchid",
      text: "桔梗 & <Jasmine> 😸",
    });
    expect(extracted.text).toContain("This is 桔梗 & <Jasmine> 😸. Hello.");
    const before = await JSZip.loadAsync(doc.bytes);
    const after = await JSZip.loadAsync(data, { checkCRC32: true });
    for (const part of Object.keys(before.files)) {
      if (before.files[part].dir) continue;
      if (part === "word/document.xml") {
        expect(await after.files[part].async("text")).toBe(
          (await before.files[part].async("text")).replace(
            "Orchid",
            "桔梗 &amp; &lt;Jasmine&gt; 😸",
          ),
        );
      } else
        expect(await after.files[part].async("uint8array")).toEqual(
          await before.files[part].async("uint8array"),
        );
    }
  });
  it("patches a unique phrase across multiple runs without losing unrelated formatting", async () => {
    const doc = await makeDownload({
      filename: "N.docx",
      content: "One **green** leaf. Second leaf.",
    });
    const patch = await patchOffice(doc.name, doc.bytes, {
      find: "green leaf",
      text: "bud",
    });
    expect(patch.extracted.text).toBe("One bud. Second leaf.");
    await expect(
      patchOffice(doc.name, doc.bytes, { find: "leaf", text: "petal" }),
    ).rejects.toThrow(/once/);
    const zip = await JSZip.loadAsync(doc.bytes);
    zip.file(
      "word/settings.xml",
      '<w:settings><w:documentProtection w:enforcement="1"/></w:settings>',
    );
    await expect(
      patchOffice(doc.name, await zip.generateAsync({ type: "nodebuffer" }), {
        find: "green",
        text: "blue",
      }),
    ).rejects.toThrow(/protected/);
  });
  it("targets a slide by display order, with no global replacement", async () => {
    const deck = await makeDownload({ filename: "D.pptx", content: slides });
    const before = await extractAttachment(deck.name, deck.bytes);
    const n = Number(
      before.text
        .split("White orchid")[0]
        .match(/\[Slide (\d+)\]/g)
        ?.at(-1)
        ?.match(/\d+/)?.[0],
    );
    expect(n).toBeGreaterThan(1);
    const { extracted } = await patchOffice(deck.name, deck.bytes, {
      find: "orchid",
      text: "daisy",
      slide: n,
    });
    expect(extracted.text).toBe(
      before.text.replace("White orchid", "White daisy"),
    );
    await expect(
      patchOffice(deck.name, deck.bytes, {
        find: "orchid",
        text: "Iris",
        slide: 100,
      }),
    ).rejects.toThrow(/matching/);
  });
  it("handles exact sheet addresses, numbers, Unicode and existing workbook styling", async () => {
    const book = await makeDownload({ filename: "Plan.xlsx", content: table });
    const data = await extractAttachment(book.name, book.bytes);
    const updates = sheetUpdates([
      { cell: "a2", from: "Guangzhou", to: "广州" },
      { cell: "B3", from: "12", to: 42 },
    ]);
    const sheet = excelSheet(data);
    verifyExcel(sheet, updates);
    const { extracted } = await patchOffice(book.name, book.bytes, {
      sheet: sheet.name,
      updates,
    });
    verifyExcel(excelSheet(extracted), updates, true);
    expect(readCells(book.name, extracted, { range: "A2:B3" }).cells).toEqual({
      A2: "广州",
      A3: "Beijing",
      B2: "10",
      B3: "42",
    });
  });
  it("leaves other shared string users, formulas, hidden cells and untouched parts alone", async () => {
    const book = await makeDownload({ filename: "Sheet.xlsx", content: table });
    const zip = await JSZip.loadAsync(book.bytes);
    const name = "xl/worksheets/sheet1.xml";
    const data =
      '<worksheet><cols><col min="3" max="3" hidden="1"/></cols><sheetData>' +
      '<row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2"><f>22+2</f><v>24</v></c><c r="C2"><v>Hidden</v></c></row>' +
      '<row r="3" hidden="1"><c r="A3"><v>12</v></c></row>' +
      '<row r="8"><c r="A8" t="s"><v>0</v></c></row></sheetData></worksheet>';
    zip.file(name, data);
    zip.file("xl/sharedStrings.xml", "<sst><si><t>Iris</t></si></sst>");
    const bytes = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
    });
    const patch = (cell: string, from = "Iris") =>
      patchOffice(book.name, bytes, {
        sheet: "Table",
        updates: [{ cell, from, to: "Lily" }],
      });
    const result = await patch("A2");
    expect(result.extracted.text).not.toContain("Hidden");
    expect(
      readCells(book.name, result.extracted, { range: "A2:C8" }).cells,
    ).toMatchObject({ A2: "Lily", B2: "24", A8: "Iris" });
    const after = await JSZip.loadAsync(result.data);
    expect(await after.files[name].async("text")).toContain(
      "<f>22+2</f><v>24</v>",
    );
    await expect(patch("B2", "24")).rejects.toThrow("Formula");
    await expect(patch("A3", "12")).rejects.toThrow();
    await expect(patch("C2", "Hidden")).rejects.toThrow();
  });
  it("leaves hidden content out of replacements and rejects inconsistent worksheet addresses", async () => {
    const doc = await makeDownload({
      filename: "Notes.docx",
      content: "Orchid",
    });
    const zip = await JSZip.loadAsync(doc.bytes);
    zip.file(
      "word/document.xml",
      "<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>Orchid</w:t></w:r>" +
        "<w:r><w:t>Orchid</w:t></w:r></w:p>",
    );
    zip.file(
      "word/settings.xml",
      '<w:settings><w:trackRevisions w:val="0"/></w:settings>',
    );
    const { extracted, data } = await patchOffice(
      doc.name,
      await zip.generateAsync({ type: "nodebuffer" }),
      { find: "Orchid", text: "Lily" },
    );
    expect(extracted.text).toBe("Lily");
    const result = await JSZip.loadAsync(data);
    expect(await result.files["word/document.xml"].async("text")).toContain(
      "<w:t>Orchid</w:t>",
    );
    const book = await makeDownload({ filename: "Q.xlsx", content: table });
    const bad = await JSZip.loadAsync(book.bytes);
    bad.file(
      "xl/worksheets/sheet1.xml",
      '<worksheet><sheetData><row r="1"><c r="A2"><v>40</v></c></row></sheetData></worksheet>',
    );
    await expect(
      extractAttachment(
        book.name,
        await bad.generateAsync({ type: "nodebuffer" }),
      ),
    ).rejects.toThrow();
  });
  it("guards CSV text rewrites without interfering with existing formulas or signed numbers", () => {
    const raw = 'Code,Qty\nabc,"=SUM(1,2)"\n';
    for (const value of [
      "=3+1",
      "  -1+2",
      "@sum(2)",
      "+total",
      "＝1",
      "\t@cmd",
    ]) {
      expect(() =>
        checkDelimitedChange("list.csv", raw, raw + 'def,"' + value + '"\n'),
      ).toThrow(/formulas/);
    }
    expect(() =>
      checkDelimitedChange("list.csv", raw, raw + "def,-4\n"),
    ).not.toThrow();
    expect(() => checkDelimitedChange("list.csv", raw, "\n,,\n")).toThrow(
      /erased/,
    );
    expect(() => checkDelimitedChange("list.tsv", "a\tb", "a\t=2")).toThrow(
      /formulas/,
    );
    expect(() =>
      checkDelimitedChange("memo.md", "test", "- [ ] todo"),
    ).not.toThrow();
  });
  it("preserves the exact punctuation and line breaks of unedited CSV and TSV fields", () => {
    const raw =
      '\uFEFFCity,"Description",N\r\n"Paris","two\nlines",2\nNice,"about ""text""",6\r\n';
    const updates = sheetUpdates([
      { cell: "B2", from: "two\nlines", to: 'new,"other"' },
      { cell: "C3", from: "6", to: -8 },
    ]);
    expect(changeDelimited("things.csv", raw, updates)).toBe(
      raw.replace("two\nlines", 'new,""other""').replace(",6", ",-8"),
    );
    expect(
      readCells("things.csv", { text: raw }, { range: "B2:C3" }).cells,
    ).toMatchObject({ B3: 'about "text"', B2: "two\nlines" });
    expect(
      changeDelimited("t.tsv", "a\tb\tc\n", [
        { cell: "B1", from: "b", to: "hi\tthere" },
      ]),
    ).toBe('a\t"hi\tthere"\tc\n');
    expect(() => sheetUpdates([...updates, ...updates])).toThrow(/one update/);
    expect(() =>
      changeDelimited("x.csv", raw, [{ cell: "C2", from: "bad", to: "4" }]),
    ).toThrow();
    expect(() =>
      changeDelimited("x.csv", raw, [
        { cell: "C2", from: "2", to: " =HYPERLINK()" },
      ]),
    ).toThrow();
  });
});
