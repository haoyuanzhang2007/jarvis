import { describe, expect, it } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { history, undo } from "@tiptap/pm/history";
import { findInPage } from "@/lib/find-in-page";
import { decorateMatches, replaceMatches, searchableBlocks } from "./find-highlights";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    toggle: { group: "block", content: "block+" },
    mention: { group: "inline", inline: true, atom: true },
    text: { group: "inline" },
  },
  marks: { bold: {} },
});
const doc = schema.node("doc", null, [
  schema.node("paragraph", null, [
    schema.text("A🔭 Te"), schema.text("st", [schema.mark("bold")]),
    schema.node("mention"), schema.text("ing test."),
  ]),
  schema.node("toggle", null, [schema.node("paragraph", null, schema.text("test"))]),
]);

function results(query: string) {
  const result = findInPage(searchableBlocks(doc), query);
  if (!result.ok) throw new Error(result.error);
  return result.matches;
}

describe("find in a rich document", () => {
  it("maps Unicode offsets, adjoining marks, nested paragraphs and inline atoms", () => {
    expect(searchableBlocks(doc).map(b => b.text)).toEqual(["A🔭 Test", "ing test.", "test"]);
    expect(results("testing")).toHaveLength(0);
    const matches = results("test");
    expect(matches).toHaveLength(3);
    const markers = decorateMatches(doc, { doc, matches, current: 2 }).find();
    expect(markers.filter(marker => marker.spec.reveal)).toHaveLength(1);
    expect(markers.filter(marker => !marker.spec.reveal)
      .map(marker => doc.textBetween(marker.from, marker.to)).sort()).toEqual(["Test", "test", "test"]);
    expect(doc.textContent).toBe("A🔭 Testing test.test");
  });

  it("replaces all matches with one undo and keeps the original rich content on undo", () => {
    const state = EditorState.create({ doc, plugins: [history()] });
    const tr = replaceMatches(state, doc, results("test"), "例子");
    expect(tr).not.toBeNull();
    let after = state.apply(tr!);
    expect(after.doc.textContent).toBe("A🔭 例子ing 例子.例子");
    expect(after.doc.child(0).child(1).type.name).toBe("mention");
    expect(undo(after, next => { after = after.apply(next); })).toBe(true);
    expect(after.doc.eq(doc)).toBe(true);
  });

  it("never replaces a stale range from before another edit", () => {
    const before = EditorState.create({ doc });
    const changed = before.apply(before.tr.insertText("new text", 1));
    const matches = results("test");
    expect(replaceMatches(changed, doc, matches, "")).toBeNull();
    expect(decorateMatches(changed.doc, { doc, matches, current: 0 }).find()).toHaveLength(0);
    const tr = replaceMatches(before, doc, [matches[0]], "");
    expect(tr?.doc.textContent).toBe("A🔭 ing test.test");
  });

  it("advances a zero-width Unicode expression past a full emoji", () => {
    const result = findInPage([{ id: "a", text: "🎨abc" }], "x*|abc", { regex: true });
    expect(result).toEqual({ ok: true, matches: [] });
  });
});
