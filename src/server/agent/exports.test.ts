import { describe, expect, it } from "vitest";
import { makeDownload, exportName } from "./exports";
import { extractAttachment } from "./reader";
import { csvToMatrix } from "@/lib/serialize";

const table = "| Name | Number | Date | Code |\n|---|---:|---|---|\n| 蓝色 | 12 | 2026-12-01 | 007 |\n| Iris | -3 | 2026-12-02 | =A1 |";
const text = "# Planner\n\nOne **Orchid**\n\n## Review\n\n- Keep text\n- Check again";

describe("generated chat downloads", () => {
  it("allows data and report formats only, with safe normalized names", () => {
    expect(exportName(" 规划表.XLSX ")).toEqual({ name: "规划表.xlsx", format: "xlsx", title: "规划表" });
    for (const name of ["~/.hidden.txt", "/a.txt", "../../a.txt", "mac.app.pdf", "test.command", ".key.md",
      "hidden\0.pdf", "f\u202efile.docx", "test.xlsx\nsh", "test.js", "macro.xlsm", "pic.svg", "a\\b.pdf", "test.html"]) {
      expect(() => exportName(name)).toThrow();
    }
  });

  it("writes typed cells to Excel and reads back dates and leading zeroes", async () => {
    const file = await makeDownload({ filename: "Table.xlsx", content: table });
    const result = await extractAttachment(file.name, file.bytes);
    expect(result.tables?.[0].rows).toEqual([
      ["Name", "Number", "Date", "Code"], ["蓝色", "12", "2026-12-01", "007"], ["Iris", "-3", "2026-12-02", "=A1"],
    ]);
    expect(result.uncached).toBe(0);
  });
  it("can produce both delimited formats and protects formulas", async () => {
    for (const ext of ["csv", "tsv"]) {
      const file = await makeDownload({ filename: "table." + ext, content: table });
      const rows = csvToMatrix(file.bytes.toString(), ext === "csv" ? "," : "\t", true);
      expect(rows[2]).toEqual(["Iris", "-3", "2026-12-02", "'=A1"]);
    }
  });
  it("creates readable document, deck and PDF output, including table cells", async () => {
    for (const ext of ["docx", "pptx", "pdf"]) {
      const content = ext === "docx" ? text + "\n\n" + table : text;
      const file = await makeDownload({ filename: "Notes." + ext, content });
      const parsed = await extractAttachment(file.name, file.bytes);
      expect(parsed.text).toContain("Orchid");
      expect(parsed.text).toContain("Review");
      if (ext === "pptx") expect(parsed.pages).toBe(2);
      if (ext === "docx") expect(parsed.text).toContain("蓝色");
    }
  }, 20_000);
  it("rejects empty, oversized and ragged tables and preserves plain text output", async () => {
    for (const content of ["", "x".repeat(181000), "a,b\nonlyone", "x\u0000"]) {
      await expect(makeDownload({ filename: "out.csv", content })).rejects.toThrow();
    }
    for (const ext of ["md", "txt"]) {
      const file = await makeDownload({ filename: "中文." + ext, content: text });
      expect(file.bytes.toString()).toBe(text);
    }
  });
});
