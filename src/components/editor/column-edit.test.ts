import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import {
  columnWeight,
  mergeLastColumn,
  moveInColumns,
  resizePair,
} from "./column-edit";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    columns: { group: "block", content: "column+" },
    column: { content: "block+" },
    paragraph: { group: "block", content: "text*" },
    text: { group: "inline" },
  },
});
const p = (s: string) =>
  schema.node("paragraph", null, s ? schema.text(s) : []);
function fixture(labels: string[], trailing = false) {
  const row = schema.node(
    "columns",
    null,
    labels.map((label) => schema.node("column", null, p(label))),
  );
  const doc = schema.node("doc", null, trailing ? [row, p("tail")] : [row]);
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, row.nodeSize - 3),
  }).tr;
}

describe("editor columns", () => {
  it("visits all five columns in order and tabs into the following block", () => {
    const tr = fixture(["One", "Two", "Three", "Four", "Five"], true);
    expect(moveInColumns(tr, "first")).toBe(true);
    const active = () => tr.selection.$from.parent.textContent;
    expect(active()).toBe("One");
    for (const text of ["Two", "Three", "Four", "Five", "tail"]) {
      expect(moveInColumns(tr, 1)).toBe(true);
      expect(active()).toBe(text);
    }
    expect(tr.docChanged).toBe(false);
    expect(moveInColumns(tr, 1)).toBe(false);
  });
  it("moves back and inserts a paragraph only at the last edge", () => {
    const tr = fixture(["One", "Two"]);
    moveInColumns(tr, -1);
    expect(tr.selection.$from.parent.textContent).toBe("One");
    moveInColumns(tr, 1);
    moveInColumns(tr, 1);
    expect(tr.doc.childCount).toBe(2);
    expect(tr.selection.$from.depth).toBe(1);
  });
  it.each([
    ["first", "second", "third"],
    ["first", "", "third"],
    ["first", "second", ""],
  ])(
    "keeps content while merging the last column of %s / %s / %s",
    (...labels) => {
      const tr = fixture(labels);
      expect(mergeLastColumn(tr, 0)).toBe(true);
      expect(tr.doc.firstChild?.childCount).toBe(2);
      expect(tr.doc.textContent).toBe(labels.join(""));
      expect(mergeLastColumn(tr, 0)).toBe(false);
      tr.doc.check();
    },
  );
  it("measures only the edited pair and clamps the smaller column", () => {
    expect(resizePair(1, 1, 256, 32)).toEqual([1.25, 0.75]);
    expect(resizePair(1, 1, 256, 999)).toEqual([1.5, 0.5]);
    expect(resizePair(2, 1, 384, -999)).toEqual([0.5, 2.5]);
    expect(resizePair(1, 1, 100, 10)).toBeNull();
    expect(columnWeight(-10)).toBe(1);
    expect(columnWeight(0.8)).toBe(0.8);
  });
});
