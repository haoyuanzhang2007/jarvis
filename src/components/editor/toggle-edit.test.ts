import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection, NodeSelection } from "@tiptap/pm/state";
import { history, undo, redo } from "@tiptap/pm/history";
import { describe, expect, it } from "vitest";
import { blocksToHtml } from "@/lib/html-export";
import { blocksToMarkdown } from "@/lib/markdown";
import { docToMarkdownFidelity } from "@/lib/markdown-fidelity";
import { prosemirrorToText } from "@/lib/blocks";
import { docToHtml } from "@/lib/serialize";
import {
  wrapToggle,
  unwrapToggle,
  toggleKey,
  toggleOpen,
  focusToggleBody,
} from "./toggle-edit";
import { consumeSlash } from "./slash-history";

const id = { default: null };
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "text*", attrs: { id } },
    heading: {
      group: "block",
      content: "text*",
      attrs: { id, level: { default: 1 } },
    },
    toggle: {
      group: "block",
      content: "block+",
      attrs: {
        id,
        summary: { default: "" },
        open: { default: true },
        titleFirst: { default: null },
      },
    },
    text: { group: "inline" },
  },
  marks: { bold: {} },
});
const p = (s: string, strong = false) =>
  schema.node(
    "paragraph",
    { id: "one" },
    s ? schema.text(s, strong ? [schema.mark("bold")] : []) : [],
  );
function init(s: string, tail = false) {
  const doc = schema.node(
    "doc",
    null,
    tail ? [p(s, true), p("Other")] : [p(s, true)],
  );
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, s.length + 1),
    plugins: [history()],
  });
}
describe("toggle list editing", () => {
  it("round trips formatted paragraphs with stable anchors", () => {
    const tr = init("Rich", true).tr,
      before = tr.doc;
    expect(wrapToggle(tr)).toBe(true);
    expect(tr.doc.firstChild?.attrs.id).toBe("one");
    expect(tr.doc.firstChild?.firstChild?.firstChild?.marks[0].type.name).toBe(
      "bold",
    );
    expect(tr.selection.$from.parentOffset).toBe(4);
    expect(unwrapToggle(tr)).toBe(true);
    expect(tr.doc.eq(before)).toBe(true);
  });
  it("opens new empty toggles, keeps blank lines and lifts a trailing child only once", () => {
    const empty = init("").tr;
    wrapToggle(empty);
    expect(empty.doc.firstChild?.attrs.open).toBe(true);
    const tr = init("Test").tr;
    wrapToggle(tr);
    expect(toggleKey(tr, "Enter")).toBe(true);
    tr.insertText("Entry");
    expect(tr.doc.firstChild?.childCount).toBe(2);
    expect(toggleKey(tr, "Shift-Tab")).toBe(true);
    expect(tr.doc.lastChild?.textContent).toBe("Entry");
    expect(tr.selection.$from.parent.textContent).toBe("Entry");
    expect(tr.selection.$from.parentOffset).toBe(5);
    expect(focusToggleBody(tr, 0)).toBe(true);
    expect(toggleKey(tr, "Backspace")).toBe(false);
    expect(toggleKey(tr, "Enter")).toBe(true);
    expect(toggleKey(tr, "Enter")).toBe(true);
    expect(tr.doc.firstChild?.childCount).toBe(4);
    expect(tr.selection.$from.depth).toBe(2);
    expect(toggleKey(tr, "Backspace")).toBe(true);
    expect(tr.selection.$from.depth).toBe(1);
    expect(tr.doc.childCount).toBe(3);
    tr.doc.check();
  });
  it("outdents at the start of the final body paragraph, preserving marks and undo", () => {
    const doc = schema.node("doc", null, [
      schema.node("toggle", { titleFirst: true }, [p("T"), p("A"), p("尾行", true)]),
      p("Next"),
    ]);
    let state = EditorState.create({ doc, plugins: [history()] });
    const tr = state.tr;
    tr.setSelection(TextSelection.create(tr.doc, 5));
    expect(toggleKey(tr, "Backspace")).toBe(false);
    tr.setSelection(TextSelection.create(tr.doc, 9));
    expect(toggleKey(tr, "Backspace")).toBe(false);
    tr.setSelection(TextSelection.create(tr.doc, 8));
    expect(toggleKey(tr, "Backspace")).toBe(true);
    expect(tr.doc.child(1).eq(doc.child(0).child(2))).toBe(true);
    expect(tr.doc.child(2).textContent).toBe("Next");
    expect(tr.selection.$from.parentOffset).toBe(0);
    state = state.apply(tr);
    undo(state, next => { state = state.apply(next); });
    expect(state.doc.eq(doc)).toBe(true);
    redo(state, next => { state = state.apply(next); });
    expect(state.doc.eq(tr.doc)).toBe(true);
  });
  it("closes onto the title and creates a sibling instead of typing invisibly", () => {
    const tr = init("Test").tr;
    wrapToggle(tr);
    toggleKey(tr, "Tab");
    tr.insertText("Hidden");
    toggleOpen(tr, 0, false);
    tr.insertText("!");
    expect(tr.doc.firstChild?.firstChild?.textContent).toBe("Test!");
    expect(toggleKey(tr, "Enter")).toBe(true);
    tr.insertText("Next");
    expect(tr.doc.firstChild?.lastChild?.textContent).toBe("Hidden");
    expect(tr.doc.lastChild?.attrs.open).toBe(false);
    expect(tr.doc.lastChild?.firstChild?.textContent).toBe("Next");
  });
  it("takes the right half to the body on a split, preserving marks", () => {
    const tr = init("HeadTail").tr;
    wrapToggle(tr);
    tr.setSelection(TextSelection.create(tr.doc, 6));
    expect(toggleKey(tr, "Enter")).toBe(true);
    expect(tr.doc.firstChild?.firstChild?.textContent).toBe("Head");
    expect(tr.doc.firstChild?.lastChild?.textContent).toBe("Tail");
    expect(tr.doc.firstChild?.lastChild?.firstChild?.marks[0].type.name).toBe(
      "bold",
    );
  });
  it("keeps an old summary and its first child distinct in search, export and conversion", () => {
    const legacy = schema.node("toggle", { summary: "Title", id: "root" }, [
      p("Body"),
    ]);
    const doc = schema.node("doc", null, [legacy]);
    expect(prosemirrorToText(doc.toJSON())).toBe("Title\nBody");
    expect(docToHtml(doc.toJSON())).toContain(
      "<summary>Title</summary><p>Body</p>",
    );
    const tr = EditorState.create({
      doc,
      selection: NodeSelection.create(doc, 0),
    }).tr;
    expect(unwrapToggle(tr)).toBe(true);
    expect(tr.doc.firstChild?.textContent).toBe("Title");
    expect(tr.doc.lastChild?.textContent).toBe("Body");
  });
  it("exports a marked title exactly once and retains its body", () => {
    const tr = init("Rich").tr;
    wrapToggle(tr);
    toggleKey(tr, "Enter");
    tr.insertText("Body");
    const doc = tr.doc.toJSON();
    expect(prosemirrorToText(doc)).toBe("Rich\nBody");
    for (const out of [
      docToHtml(doc),
      blocksToHtml(doc.content),
      blocksToMarkdown(doc.content),
      docToMarkdownFidelity(doc),
    ]) {
      expect(out.match(/Rich/g)).toHaveLength(1);
      expect(out).toContain("Body");
      expect(out).toMatch(/(\*\*Rich\*\*|<strong>Rich<\/strong>)/);
    }
  });
});
describe("slash filter and PM history", () => {
  it.each(["/turn toggle", "／转换为折叠", "/blue"])(
    "does not resurrect %s after a delayed selection",
    (cmd) => {
      let state = init("Bold");
      const original = state.doc;
      state = state.apply(state.tr.insertText(cmd).setTime(1000));
      expect(consumeSlash(state, 1, state.selection.from - 1)).toBeNull();
      const cleanup = consumeSlash(state, 5, state.selection.from);
      state = state.apply(cleanup!.setTime(12000));
      const tr = state.tr;
      wrapToggle(tr);
      state = state.apply(tr.setTime(12002));
      const changed = state.doc;
      undo(state, (tr) => {
        state = state.apply(tr);
      });
      expect(state.doc.eq(original)).toBe(true);
      redo(state, (tr) => {
        state = state.apply(tr);
      });
      expect(state.doc.eq(changed)).toBe(true);
    },
  );
});
