import { describe, expect, it } from "vitest";
import { answerTable, columnNames, columnType, importIssue, nextOrder, tableExport, visibleRows } from "./assistant-table";
import { csvToMatrix } from "./serialize";

describe("interactive chat tables", () => {
  const doc = "## Plans\n\n| Item | Number | Date |\n|---|---:|---|\n| **One** | 12.4 | 2026-10-01 |\n| Two | -3 | 2026-10-02 |";
  it("projects the specific table out of the stored Markdown", () => {
    expect(answerTable(doc, 0)).toBeUndefined();
    expect(answerTable(doc, 1)).toEqual({ title: "Plans", headers: ["Item", "Number", "Date"],
      rows: [["One", "12.4", "2026-10-01"], ["Two", "-3", "2026-10-02"]] });
  });
  it("filters across columns, sorts numbers, leaves blanks last and cycles back to the original order", () => {
    const rows = [["Alpha", "12.1"], ["Beta", ""], ["Blue 3", "-5"], ["Blue 2", "3"]];
    const asc = nextOrder(null, 1);
    const desc = nextOrder(asc, 1);
    expect(visibleRows(rows, "", asc)).toEqual([2, 3, 0, 1]);
    expect(visibleRows(rows, "", desc)).toEqual([0, 3, 2, 1]);
    expect(visibleRows(rows, "", nextOrder(desc, 1))).toEqual([0, 1, 2, 3]);
    expect(visibleRows(rows, "BLUE -5", desc)).toEqual([2]);
    expect(visibleRows(rows, "blue", nextOrder(desc, 0))).toEqual([3, 2]);
  });
  it("copies or exports visible rows safely, preserving quotes, punctuation, negative numbers and newlines", () => {
    const data = { headers: ["Title", "Amount"], rows: [["=A1", "-2"], ["a,\"b\nc", "12"], ["skip", "4"], ["\t+cmd", "@A2"]] };
    for (const delimiter of [",", "\t"] as const) {
      const csv = tableExport(data, [3, 1, 0], delimiter);
      expect(csvToMatrix(csv, delimiter, true)).toEqual([data.headers, ["'\t+cmd", "'@A2"], data.rows[1], ["'=A1", "-2"]]);
      expect(() => csvToMatrix('"open', delimiter, true)).toThrow();
    }
  });
  it("infers lossless types only, and gives repeated fields distinct names", () => {
    const rows = [["5", "01", "3.00", "2024-02-29", "true", "10000000000000000", "-1", "2023-02-29"]];
    expect(rows[0].map((_, i) => columnType(rows, i))).toEqual(
      ["TEXT", "TEXT", "TEXT", "DATE", "CHECKBOX", "TEXT", "NUMBER", "TEXT"]);
    expect(columnNames(["Name", "", "name", "Name"])).toEqual(["Name", "Column 2", "name 2", "Name 3"]);
    expect(importIssue({ rows, headers: ["x"] })).toBe("columns");
    expect(importIssue({ headers: ["Name"], rows: [["X".repeat(501)]] })).toBe("length");
    expect(importIssue({ headers: ["Name"], rows: Array.from({length: 501}, () => ["ok"]) })).toBe("size");
  });
});
