import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, Plugin, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { BlockIds } from "./extensions/block-ids";
import { continueAfterBlock, finishHeading, finishQuote, preserveComposingHeading } from "./line-edit";

const schema = getSchema([StarterKit, BlockIds]);
function at(text: string, offset: number, type = "heading") {
  const row = schema.node(type, { id: "title", level: 2 }, text ? schema.text(text) : []);
  const doc = schema.node("doc", null, row);
  return EditorState.create({ doc, selection: TextSelection.create(doc, offset + 1) });
}

describe("continue after selected blocks", () => {
  it("creates or reuses exactly one writable line between two ordinary paragraphs", () => {
    const p = (id: string) => schema.node("paragraph", { id }, schema.text(id));
    for (const reusable of [true, false]) {
      const tail = p("after");
      const blank = schema.node("paragraph", { id: "existing" });
      const doc = schema.node("doc", null, [p("before"), p("last"), ...(reusable ? [blank] : []), tail]);
      const tr = continueAfterBlock(EditorState.create({ doc }).tr, doc.child(0).nodeSize);
      expect(tr.selection.$from.parent).toBe(tr.doc.child(2));
      if (reusable) expect(tr.doc.child(2)).toBe(blank);
      tr.insertText("added");
      expect(tr.doc.textContent).toBe("beforelastaddedafter");
      expect(tr.doc.childCount).toBe(4);
      expect(tr.doc.lastChild).toBe(tail);
    }
  });
});

describe("quote boundaries", () => {
  const p = (text: string) => schema.node("paragraph", null, text ? schema.text(text) : []);
  function quote(from: number, to = from, rows = [schema.node("paragraph", null, [
    schema.text("甲"), schema.text("乙", [schema.mark("bold")]), schema.node("hardBreak"), schema.text("丙"),
  ])]) {
    const wrapper = schema.node("blockquote", { id: "q" }, rows);
    const doc = schema.node("doc", null, [wrapper, p("next")]);
    return EditorState.create({ doc, selection: TextSelection.create(doc, from + 2, to + 2) });
  }
  it("inserts a paragraph before a quote at its start, keeping the caret on the quote", () => {
    const before = quote(0);
    const tr = finishQuote(before)!;
    expect(tr.doc.child(1)).toBe(before.doc.firstChild);
    expect(tr.selection.$from.parent).toBe(tr.doc.child(1).firstChild);
    expect(tr.selection.$from.parentOffset).toBe(0);
  });
  it("maps the rich suffix into an ordinary paragraph without losing a soft break", () => {
    const tr = finishQuote(quote(1))!;
    tr.doc.check();
    expect(tr.doc.firstChild?.attrs.id).toBe("q");
    expect(tr.doc.child(1).toString()).toBe('paragraph(bold("乙"), hardBreak, "丙")');
    expect(tr.doc.child(1).attrs.id).not.toBe("q");
    expect(tr.selection.$from.parent).toBe(tr.doc.child(1));
    expect(tr.selection.$from.parentOffset).toBe(0);
    expect(tr.mapping.map(5)).toBe(tr.selection.from + 2);
    expect(finishQuote(quote(1, 2))!.doc.child(1).toString()).toBe('paragraph(hardBreak, "丙")');
  });
  it("exits on one Return at the end and preserves the link target when unwrapping", () => {
    const state = quote(4);
    const tr = finishQuote(state)!;
    expect(tr.doc.firstChild).toBe(state.doc.firstChild);
    expect(tr.doc.child(1).content.size).toBe(0);
    expect(tr.selection.$from.parent).toBe(tr.doc.child(1));
    expect(tr.doc.lastChild?.textContent).toBe("next");
    expect(finishQuote(quote(0, 0, [p("")]))!.doc.firstChild?.attrs.id).toBe("q");
    expect(finishQuote(quote(0), "Backspace")!.doc.firstChild?.attrs.id).toBe("q");
    expect(finishQuote(quote(1), "Backspace")).toBeNull();
  });
  it("does not split an imported quote around its interior paragraphs", () => {
    const rows = [p("A"), p("BC")];
    expect(finishQuote(quote(1, 1, rows))).toBeNull();
    const tr = finishQuote(quote(4, 4, rows))!;
    expect(tr.doc.toString()).toBe('doc(blockquote(paragraph("A"), paragraph("B")), paragraph("C"), paragraph("next"))');
  });
});

describe("heading Return", () => {
  it.each(["", " ", "\u00a0\u200b", "正文"])("splits into plain text with suffix %j", suffix => {
    const tr = finishHeading(at("标题" + suffix, 2))!;
    tr.doc.check();
    expect(tr.doc.firstChild?.attrs).toMatchObject({ level: 2, id: "title" });
    expect(tr.doc.firstChild?.textContent).toBe("标题");
    expect(tr.selection.$from.parent.type.name).toBe("paragraph");
    expect(tr.selection.$from.parent.textContent).toBe(suffix === "正文" ? suffix : "");
    expect(tr.selection.$from.parent.attrs.id).not.toBe("title");
    expect(tr.storedMarks).toEqual([]);
  });
  it("leaves the original heading node intact when adding the next paragraph", () => {
    const state = at("实习项目", 4);
    const tr = finishHeading(state)!;
    expect(tr.doc.firstChild).toBe(state.doc.firstChild);
    expect(tr.doc.toString()).toBe('doc(heading("实习项目"), paragraph)');
    expect(tr.selection.$from.parent).toBe(tr.doc.lastChild);
  });
  it.each(["## 美团", "##　美团"])("accepts a complete IME commit %s", text => {
    const tr = finishHeading(at(text, text.length, "paragraph"))!;
    expect(tr.doc.toString()).toBe('doc(heading("美团"), paragraph)');
    expect(tr.doc.firstChild?.attrs).toMatchObject({ id: "title", level: 2 });
  });
  it.each(["# 标题", "##　标题", "### 标题"])("respects the committed level after a soft break in %s", text => {
    const level = text.trim().split(/\s+/)[0].length;
    const row = schema.node("paragraph", { id: "source" }, [
      schema.text("上一行"), schema.node("hardBreak"), schema.text(text),
    ]);
    const doc = schema.node("doc", null, row);
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, row.nodeSize - 1) });
    const tr = finishHeading(state)!;
    tr.doc.check();
    expect(tr.doc.toString()).toBe('doc(paragraph("上一行"), heading("标题"), paragraph)');
    expect(tr.doc.firstChild?.attrs.id).toBe("source");
    expect(tr.doc.child(1).attrs).toMatchObject({ level, id: null });
    expect(tr.selection.$from.parent).toBe(tr.doc.lastChild);
    expect(finishHeading(at(text, text.length, "paragraph"))?.doc.firstChild?.attrs.level).toBe(level);
  });
  it("leaves a following line intact and respects code marks on the marker", () => {
    const rows = [schema.text("first"), schema.node("hardBreak"), schema.text("# title"), schema.node("hardBreak"), schema.text("tail")];
    const withMark = (code: boolean) => {
      const row = schema.node("paragraph", null,
        rows.map((n, i) => i === 2 && code ? n.mark([schema.mark("code")]) : n));
      const doc = schema.node("doc", null, row);
      return EditorState.create({ doc, selection: TextSelection.create(doc, 14) });
    };
    expect(finishHeading(withMark(true))).toBeNull();
    expect(finishHeading(withMark(false))?.doc.toString()).toBe('doc(paragraph("first"), heading("title"), paragraph("tail"))');
  });
  it("accepts compact H2 at the end and leaves ordinary text, tags and code alone", () => {
    const tr = finishHeading(at("##标题", 4, "paragraph"))!;
    expect(tr.doc.firstChild?.type.name).toBe("heading");
    expect(tr.doc.firstChild?.attrs.level).toBe(2);
    expect(tr.doc.textContent).toBe("标题");
    expect(tr.selection.$from.parent.type.name).toBe("paragraph");
    expect(finishHeading(at("#标签", 3, "paragraph"))).toBeNull();
    expect(finishHeading(at("##标题", 4, "codeBlock"))).toBeNull();
    expect(finishHeading(at("##标题", 3, "paragraph"))).toBeNull();
  });
  it("replaces a soft break after the title without discarding the next line", () => {
    const row = schema.node("heading", { level: 2 }, [
      schema.text("标题"), schema.node("hardBreak"), schema.text("正文"),
    ]);
    const doc = schema.node("doc", null, row);
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 3) });
    const tr = finishHeading(state)!;
    expect(tr.doc.toString()).toBe('doc(heading("标题"), paragraph("正文"))');
  });
  it("exits an empty heading without leaving a phantom outline entry", () => {
    expect(finishHeading(at("", 0))!.doc.toString()).toBe("doc(paragraph)");
  });
});

describe("WebKit candidate replacement", () => {
  function composing() {
    const first = at("mei'tuan", 8).doc.firstChild!;
    const doc = schema.node("doc", null, [first, schema.node("paragraph", { id: "tail" })]);
    return EditorState.create({
      doc,
      selection: TextSelection.create(doc, 9),
      plugins: [new Plugin({ appendTransaction: preserveComposingHeading })],
    });
  }

  it("keeps H2 through deletion of marked text, candidate commit and Return", () => {
    const state = composing();
    const temporary = schema.node("paragraph", null, schema.node("hardBreak"));
    const remove = state.tr.replaceWith(0, 10, temporary).setMeta("composition", 1);
    remove.setSelection(TextSelection.create(remove.doc, 1));
    const between = state.apply(remove);
    expect(between.doc.toString()).toBe("doc(heading, paragraph)");
    const committed = between.apply(between.tr.insertText("美团").setMeta("composition", 1));
    expect(committed.doc.firstChild?.attrs).toMatchObject({ id: "title", level: 2 });
    expect(committed.doc.toString()).toBe('doc(heading("美团"), paragraph)');
    expect(committed.selection.from).toBe(3);
    const next = committed.apply(finishHeading(committed)!);
    expect(next.doc.firstChild).toBe(committed.doc.firstChild);
    expect(next.selection.$from.parent.type.name).toBe("paragraph");
    expect(next.doc.lastChild?.attrs.id).toBe("tail");
  });

  it("keeps committed characters when the IME replaces the block in one step", () => {
    const state = composing();
    const tr = state.tr.replaceWith(0, 10, schema.node("paragraph", null, schema.text("美团")));
    tr.setSelection(TextSelection.create(tr.doc, 3)).setMeta("composition", 2);
    expect(state.apply(tr).doc.toString()).toBe('doc(heading("美团"), paragraph)');
  });

  it("allows deliberate paragraph conversion and full block deletion", () => {
    const state = composing();
    const plain = state.apply(state.tr.setNodeMarkup(0, schema.nodes.paragraph));
    expect(plain.doc.firstChild?.type.name).toBe("paragraph");
    const deleted = state.apply(state.tr.delete(0, 10).setMeta("composition", 1));
    expect(deleted.doc.toString()).toBe("doc(paragraph)");
    expect(deleted.doc.firstChild?.attrs.id).toBe("tail");
  });
});
