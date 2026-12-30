import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import PDFDocument from "pdfkit";
import { attachmentFormat, attachmentLimit } from "@/lib/agent-files";
import { extractAttachment } from "./reader";

async function pdf(mode = "") {
  const source = new PDFDocument(
    mode === "password" ? { userPassword: "test" } : {},
  );
  if (mode !== "blank") {
    source.text("First line");
    source.addPage().text("Second line");
  }
  source.end();
  const parts: Buffer[] = [];
  for await (const part of source) parts.push(part);
  return Buffer.concat(parts);
}

async function office(files: Record<string, string>) {
  const zip = new JSZip();
  for (const [key, value] of Object.entries(files)) zip.file(key, value);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

describe("isolated attachment reader", () => {
  it("reads an iOS-style Identity-H PDF offline, with no embedded ToUnicode map", async () => {
    // This minimal page exercises the same Adobe-Japan1 CIDs as the first
    // two characters of the Chinese heading in the native iOS export test.
    const stream = "BT /C1 18 Tf 20 100 Td <0744067f> Tj ET";
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 200] /Resources << /Font << /C1 4 0 R >> >> /Contents 6 0 R >>",
      "<< /Type /Font /Subtype /Type0 /BaseFont /HiraginoSans /Encoding /Identity-H /DescendantFonts [5 0 R] >>",
      "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HiraginoSans /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 6 >> >>",
      "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
    ];
    let data = "%PDF-1.4\n";
    const offsets = objects.map((object, i) => {
      const start = data.length;
      data += (i + 1) + " 0 obj\n" + object + "\nendobj\n";
      return start;
    });
    const start = data.length;
    data += "xref\n0 7\n0000000000 65535 f \n";
    for (const pos of offsets) data += String(pos).padStart(10, "0") + " 00000 n \n";
    data += "trailer\n<< /Root 1 0 R /Size 7 >>\nstartxref\n" + start + "\n%%EOF\n";
    const result = await extractAttachment("note.pdf", Buffer.from(data));
    expect(result.text).toBe("[Page 1]\n月球");
  });
  it("keeps PDF pages distinct and rejects password protected or scanned files without leaking the error", async () => {
    const data = await pdf();
    const result = await extractAttachment("demo.pdf", data);
    expect(result.text).toBe("[Page 1]\nFirst line\n\n[Page 2]\nSecond line");
    expect(result.pages).toBe(2);
    await expect(
      extractAttachment("demo.pdf", await pdf("password")),
    ).rejects.toThrow("password protected");
    await expect(
      extractAttachment("demo.pdf", await pdf("blank")),
    ).rejects.toThrow("No selectable text");
    await expect(
      extractAttachment("demo.pdf", Buffer.from("not a PDF")),
    ).rejects.toThrow("could not be read");
    const stop = new AbortController();
    const read = extractAttachment("demo.pdf", data, stop.signal);
    stop.abort();
    await expect(read).rejects.toMatchObject({ name: "AbortError" });
  }, 20_000);

  it("extracts Word paragraph text only, excluding deleted text, comments, metadata and field instructions", async () => {
    const buffer = await office({
      "word/document.xml":
        "<w:document><w:body><w:p><w:r><w:t>苹果 &amp; Orange</w:t></w:r>" +
        "<w:del><w:r><w:t>discard</w:t></w:r></w:del><w:instrText>do not run</w:instrText></w:p>" +
        "<w:p><w:t>第二段</w:t></w:p></w:body></w:document>",
      "word/comments.xml": "<private>comment</private>",
      "docProps/core.xml": "<author>real name</author>",
    });
    const doc = await extractAttachment("doc.DOCX", buffer);
    expect(doc.text).toBe("苹果 & Orange\n第二段");
    const entity = await office({
      "word/document.xml":
        '<!DOCTYPE root [<!ENTITY test "no">]><w:t>&test;</w:t>',
    });
    await expect(extractAttachment("doc.docx", entity)).rejects.toThrow(
      "could not be read",
    );
  });
  it("skips hidden Word runs and slide shapes, including inside grouped objects", async () => {
    const word = await office({
      "word/document.xml":
        "<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>hidden</w:t></w:r>" +
        '<w:r><w:rPr><w:webHidden w:val="off"/></w:rPr><w:t>visible</w:t></w:r></w:p>',
    });
    expect((await extractAttachment("demo.docx", word)).text).toBe("visible");
    const slides = await office({
      "ppt/slides/slide1.xml":
        '<p:sld><p:grpSp><p:sp><p:nvSpPr><p:cNvPr hidden="1"/></p:nvSpPr>' +
        "<a:p><a:t>private</a:t></a:p></p:sp><p:sp><a:p><a:t>public</a:t></a:p></p:sp></p:grpSp></p:sld>",
    });
    expect((await extractAttachment("deck.pptx", slides)).text).toBe(
      "[Slide 1]\npublic",
    );
  });
  it("keeps slide numbers in presentation order and ignores hidden slides", async () => {
    const slides = await office({
      "ppt/_rels/presentation.xml.rels":
        '<Relationships><Relationship Id="A" Target="slides/slide2.xml"/>' +
        '<Relationship Id="B" Target="slides/slide1.xml"/><Relationship Id="C" Target="slides/slide3.xml"/></Relationships>',
      "ppt/presentation.xml":
        '<p:presentation><p:sldId r:id="A"/><p:sldId r:id="B"/><p:sldId r:id="C"/></p:presentation>',
      "ppt/slides/slide1.xml": "<p:sld><a:p><a:t>Slide B</a:t></a:p></p:sld>",
      "ppt/slides/slide2.xml": "<p:sld><a:p><a:t>Slide A</a:t></a:p></p:sld>",
      "ppt/slides/slide3.xml":
        '<p:sld show="0"><a:p><a:t>not for display</a:t></a:p></p:sld>',
    });
    const parsed = await extractAttachment("talk.pptx", slides);
    expect(parsed.text).toBe("[Slide 1]\nSlide A\n\n[Slide 2]\nSlide B");
  });
  it("returns visible sheet data with sparse columns and cached values, never running formulas", async () => {
    const data = await office({
      "xl/workbook.xml":
        '<workbook><sheets><sheet name="Rows" r:id="A"/><sheet name="Hidden" state="hidden" r:id="B"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels":
        '<Relationships><Relationship Id="A" Target="worksheets/sheet1.xml"/></Relationships>',
      "xl/sharedStrings.xml":
        "<sst><si><t>Name</t></si><si><t>Ada</t><rPh><t>annotation</t></rPh></si></sst>",
      "xl/worksheets/sheet1.xml":
        '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Score</t></is></c></row>' +
        '<row hidden="1"><c><v>hidden</v></c></row><row><c r="A3" t="s"><v>1</v></c><c r="B3"><f>ignored</f></c>' +
        '<c r="C3"><f>5+5</f><v>10</v></c></row></sheetData></worksheet>',
    });
    expect(await extractAttachment("plans.xlsx", data)).toMatchObject({
      uncached: 1,
      tables: [
        {
          name: "Rows",
          rows: [
            ["Name", "", "Score"],
            ["Ada", "", "10"],
          ],
        },
      ],
    });
  });
  it("bounds file grants and the actual inflated XML before parsing", async () => {
    expect(attachmentLimit("notes.pdf")).toBe(16 * 1024 * 1024);
    expect(attachmentLimit("notes.mdown")).toBe(1024 * 1024);
    expect(attachmentFormat("macro.xlsm")).toBeUndefined();
    const huge = await office({
      "word/document.xml": "<w:t>" + "x".repeat(7 * 1024 * 1024) + "</w:t>",
    });
    await expect(extractAttachment("big.docx", huge)).rejects.toThrow(
      "too large",
    );
  });
});
