import { describe, expect, it } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { history, undoDepth } from "@tiptap/pm/history";
import { externalEdit, changedBlocks } from "./agent-edits";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { attrs: { id: { default: null } }, content: "text*" },
    text: {},
  },
});
const p = (id: string, text: string) => schema.node("paragraph", { id }, text ? schema.text(text) : undefined);
const doc = (...lines: string[]) => schema.node("doc", {}, lines.map((line, i) => p("p" + i, line)));

describe("applying already saved changes to a live editor", () => {
  it("maps a caret in untouched text and never creates a second undo step", () => {
    const before = doc("😀", "stay", "also unchanged");
    const after = doc("next version", "stay", "also unchanged");
    const state = EditorState.create({
      doc: before, selection: TextSelection.create(before, before.firstChild!.nodeSize + 3), plugins: [history()],
    });
    const tr = externalEdit(state, after)!;
    expect(tr.getMeta("preventUpdate")).toBe(true);
    const next = state.apply(tr);
    expect(undoDepth(next)).toBe(0);
    expect(next.selection.$anchor.parentOffset).toBe(2);
    expect(next.selection.$anchor.parent.textContent).toBe("stay");
    expect(next.doc.eq(after)).toBe(true);
    expect(changedBlocks(before, after).find()).toHaveLength(1);
    expect(externalEdit(next, after)).toBeNull();
  });
  it("does not flash unchanged neighbours on insertion and deletion", () => {
    const a = p("a", "Alpha"), b = p("b", "Beta"), c = p("c", "Beta");
    const first = schema.node("doc", {}, [a, b]);
    const next = schema.node("doc", {}, [a, c, b]);
    expect(changedBlocks(first, next).find().map(d => d.from)).toEqual([a.nodeSize]);
    expect(changedBlocks(next, first).find()).toHaveLength(0);
    expect(externalEdit(EditorState.create({ doc: first }), next)?.doc.eq(next)).toBe(true);
  });
  it.each([["aaaa", "aaa"], ["😍aaa", "😄aaa"], ["a", ""], ["", "b"], ["abc", "abcabc"]])(
    "preserves exact repeated text edits %s → %s", (oldText, newText) => {
      const after = doc(newText);
      const state = EditorState.create({ doc: doc(oldText) });
      expect(externalEdit(state, after)?.doc.eq(after)).toBe(true);
    },
  );
});

