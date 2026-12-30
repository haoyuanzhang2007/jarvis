import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table/kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import { describe, expect, it } from "vitest";
import { BlockIds } from "./extensions/block-ids";
import { TablePresentation } from "./extensions/table-presentation";
import { currentCell } from "./simple-table";
import { wholeBlockSelection } from "./whole-block-selection";
import { cellSelectionText, insertPipeTable, pasteTable } from "./table-clipboard";

const schema = getSchema([StarterKit, BlockIds, TableKit, TablePresentation]);
const { doc, paragraph, table, tableCell, tableHeader, tableRow } = schema.nodes;
function empty(text = "") {
  const content = paragraph.create({ id: "origin" }, text ? schema.text(text) : null);
  const body = doc.create(null, [content, paragraph.create({ id: "end" }, schema.text("following"))]);
  return EditorState.create({ doc: body, selection: TextSelection.create(body, content.nodeSize - 1), plugins: [history()] });
}
it("replaces selected top-level blocks with a table and leaves the following text alone", () => {
  const before = empty("remove this");
  const range = wholeBlockSelection(before, { anchorId: "origin", headId: "origin" })!;
  const state = before.apply(before.tr.setSelection(range));
  const next = state.apply(pasteTable(state, "Name\tScore\nAmy\t9", "")!);
  expect(next.doc.firstChild?.type).toBe(table);
  expect(next.doc.firstChild?.lastChild?.lastChild?.textContent).toBe("9");
  expect(next.doc.lastChild).toBe(before.doc.lastChild);
  expect(next.selection.$from.parent.textContent).toBe("");
  expect(undo(next, tr => expect(next.apply(tr).doc.eq(before.doc)).toBe(true))).toBe(true);
});

function grid(index: number, end?: number) {
  const rows = [0, 1, 2].map(r => tableRow.create(null, [0, 1, 2].map(c =>
    (r ? tableCell : tableHeader).create({ colwidth: [100 + c], backgroundColor: "blue" },
      paragraph.create(null, schema.text(String(r) + c))))));
  const first = table.create({ id: "source" }, rows);
  const body = doc.create(null, [first, paragraph.create()]);
  const pos = TableMap.get(first).map;
  const selection = end !== undefined ? CellSelection.create(body, pos[index] + 1, pos[end] + 1)
    : TextSelection.create(body, pos[index] + 3);
  return EditorState.create({ doc: body, selection, plugins: [history()] });
}
const content = (s: EditorState) => s.doc.firstChild!.content.content.map(row =>
  row.content.content.map(cell => cell.textContent));

describe("pipe shortcut and spreadsheet clipboard", () => {
  it("keeps the original block ID and lands at the start of the first body cell", () => {
    const s = empty("| 姓名 | 分数 |");
    const tr = insertPipeTable(s, { from: 1, to: s.selection.from }, ["姓名", "分数"])!;
    const next = s.apply(tr);
    expect(content(next)).toEqual([["姓名", "分数"], ["", ""]]);
    expect(next.doc.firstChild?.attrs.id).toBe("origin");
    expect(next.doc.lastChild).toBe(s.doc.lastChild);
    expect(currentCell(next)?.head).toMatchObject({ top: 1, left: 0 });
    expect(next.selection.$from.parentOffset).toBe(0);
    expect(insertPipeTable(s, { from: 1, to: s.selection.from - 1 }, ["姓名"])).toBeNull();
  });

  it("inserts a grid on a blank line and keeps further typing out of the last cell and next paragraph", () => {
    const s = empty();
    const tr = pasteTable(s, "Name\tScore\r\nAmy\t9\r\nBo\t12\r\n", "")!;
    const next = s.apply(tr);
    expect(next.doc.firstChild?.attrs.id).toBe("origin");
    expect(next.doc.firstChild?.firstChild?.firstChild?.type).toBe(tableHeader);
    expect(content(next)).toEqual([["Name", "Score"], ["Amy", "9"], ["Bo", "12"]]);
    expect(next.selection.$from.parent).toBe(next.doc.child(1));
    expect(next.doc.lastChild).toBe(s.doc.lastChild);
    expect(undo(next, back => expect(next.apply(back).doc.eq(s.doc)).toBe(true))).toBe(true);
  });

  it.each(["a,b\nc,d", "one\tline", "a\tb\nc", "\tfirst\n\tsecond", "a\tb\n\"unclosed\tc", "a\tb\n\nc\td"])(
    "leaves ambiguous text alone: %j", raw => {
      expect(pasteTable(empty(), raw, "")).toBeNull();
    });

  it("never converts the middle of prose or a preformatted snippet", () => {
    const text = "a\tb\nc\td";
    expect(pasteTable(empty("start"), text, "")).toBeNull();
    expect(pasteTable(empty(), text, "<pre>" + text + "</pre>")).toBeNull();
  });

  it("expands down and right, preserves the header, column width, cell tone and untouched neighbours", () => {
    const s = grid(2);
    const next = s.apply(pasteTable(s, "A\tB\nC\tD\nE\tF\nG\tH", "")!);
    next.doc.check();
    const result = next.doc.firstChild!;
    expect(TableMap.get(result).problems).toBeNull();
    expect(content(next)).toEqual([
      ["00","01","A","B"], ["10","11","C","D"], ["20","21","E","F"], ["","","G","H"],
    ]);
    expect(result.firstChild?.lastChild?.type).toBe(tableHeader);
    expect(result.child(1).child(2).attrs).toMatchObject({ colwidth: [102], backgroundColor: "blue" });
    expect(next.selection).toBeInstanceOf(CellSelection);
    expect(undo(next, back => expect(next.apply(back).doc.eq(s.doc)).toBe(true))).toBe(true);
  });

  it("fills a reversed selection using the selected rectangle, keeping quoted newlines, tabs and empty cells", () => {
    const s = grid(8, 4);
    const raw = '  first\t"b""c"\n"x\n\ty"\t';
    const next = s.apply(pasteTable(s, raw, "")!);
    expect(cellSelectionText(next)).toBe(raw);
    expect(content(next)).toEqual([["00","01","02"], ["10","  first",'b"c'], ["20","x\ty",""]]);
    expect(currentCell(next)?.box).toEqual({ left: 1, top: 1, right: 3, bottom: 3 });
  });

  it("keeps rich HTML cells in the destination grid without nesting a table or leaking source header positions", () => {
    const html = "<table><tr><th>A</th><th>B</th></tr><tr><td><b>bold</b></td><td>9</td></tr></table>";
    const s = grid(3);
    const next = s.apply(pasteTable(s, "A\tB\nbold\t9", html)!);
    const result = next.doc.firstChild!;
    expect(result.child(1).firstChild?.type).toBe(tableCell);
    expect(result.child(1).firstChild?.firstChild?.type).toBe(paragraph);
    expect(result.child(2).firstChild?.firstChild?.firstChild?.marks[0].type.name).toBe("bold");
    expect(cellSelectionText(next)).toBe("A\tB\nbold\t9");
    expect(cellSelectionText(s)).toBe("");
  });
});
