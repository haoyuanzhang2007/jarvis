import { getSchema } from "@tiptap/core";
import { Fragment, Slice } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { history, undo } from "@tiptap/pm/history";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { literalPaste, pasteTextLines } from "./literal-paste";

const schema = getSchema([StarterKit]);
const html = new Slice(Fragment.fromArray([
  schema.node("heading", { level: 2 }, schema.text("Header")),
  schema.node("paragraph", {}, [schema.text("Bold", [schema.mark("bold")]), schema.node("hardBreak"), schema.text("Tail")]),
]), 1, 1);
function state(type: "codeBlock" | "paragraph" = "codeBlock") {
  const doc = schema.node("doc", {}, schema.node(type, { language: "js" }, schema.text("axb")));
  return EditorState.create({ doc, selection: TextSelection.create(doc, 2, 3), plugins: [history()] });
}

describe("literal text paste", () => {
  it("matches the target typography across lines without continuing a link", () => {
    const marks = [schema.mark("bold"), schema.mark("link", { href: "https://example.org" })];
    const doc = schema.node("doc", null, schema.node("paragraph", null, schema.text("before", marks)));
    const s = EditorState.create({ doc, selection: TextSelection.create(doc, 3) });
    const tr = literalPaste(s, "one\n\n## two", html, "match")!;
    expect(tr.doc.childCount).toBe(3);
    expect(tr.doc.child(0).lastChild?.marks.map(m => m.type.name)).toEqual(["bold"]);
    expect(tr.doc.child(1).content.size).toBe(0);
    expect(tr.doc.child(2).firstChild?.text).toBe("## two");
    expect(tr.doc.child(2).firstChild?.marks.map(m => m.type.name)).toEqual(["bold"]);
    expect(tr.doc.child(2).lastChild?.marks).toEqual(doc.firstChild?.firstChild?.marks);
    const plain = literalPaste(s, "text", html, "plain")!;
    expect(plain.doc.firstChild?.child(1).marks).toEqual([]);
  });

  it("uses explicit typing marks in an empty paragraph and drops incoming styles in code", () => {
    const doc = schema.node("doc", null, schema.node("paragraph"));
    const s = EditorState.create({ doc, storedMarks: [schema.mark("italic")] });
    expect(literalPaste(s, "x", html, "match")!.doc.toString()).toBe('doc(paragraph(italic("x")))');
    expect(literalPaste(state(), "x", html, "match")!.doc.firstChild?.firstChild?.marks).toEqual([]);
  });

  it("keeps indentation, empty lines, URL characters, language, suffix and an undoable selection", () => {
    const s = state();
    const raw = "  foo\r\n\tbar\r\n\r\nhttps://example.org/\r";
    const tr = literalPaste(s, raw, html)!;
    const after = s.apply(tr);
    const expected = "  foo\n\tbar\n\nhttps://example.org/\n";
    expect(after.doc.firstChild?.type.name).toBe("codeBlock");
    expect(after.doc.firstChild?.attrs.language).toBe("js");
    expect(after.doc.textContent).toBe("a" + expected + "b");
    expect(after.selection.from).toBe(expected.length + 2);
    expect(after.doc.firstChild?.firstChild?.marks).toEqual([]);
    expect(tr.getMeta("preventAutolink")).toBe(true);
    expect(undo(after, undoTr => expect(after.apply(undoTr).doc.eq(s.doc)).toBe(true))).toBe(true);
  });

  it("preserves only the text of parsed HTML when plain text is absent", () => {
    expect(literalPaste(state(), "", html)?.doc.textContent).toBe("aHeader\nBold\nTailb");
    expect(literalPaste(state(), "", Slice.empty)).toBeNull();
  });

  it("strips source formatting on request and leaves ordinary styled paste alone", () => {
    const s = state("paragraph");
    expect(literalPaste(s, "raw", html)).toBeNull();
    const tr = literalPaste(s, "first\n\nthird\n", html, "plain")!;
    expect(tr.doc.toString()).toBe('doc(paragraph("afirst"), paragraph, paragraph("third"), paragraph("b"))');
    expect(tr.selection.$from.parentOffset).toBe(0);
    expect(tr.selection.$from.parent).toBe(tr.doc.lastChild);
  });

  it.each(["\n", "\r\n", "\r"])("preserves deliberate blank lines with %j line endings", end => {
    const s = state("paragraph");
    expect(pasteTextLines(s, "1" + end + "2")).toBeNull();
    const tr = pasteTextLines(s, "1" + end + end + "2")!;
    expect(tr.doc.toString()).toBe('doc(paragraph("a1"), paragraph, paragraph("2b"))');
  });
});
