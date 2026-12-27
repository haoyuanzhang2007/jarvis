import { getSchema } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { codeHighlighting, highlightKey } from "./code-highlighting";

const schema = getSchema([StarterKit]);
const paragraph = schema.node("paragraph", null, schema.text("Intro"));
const code = (source: string, language?: string) =>
  schema.node("codeBlock", { language }, source ? schema.text(source) : []);
const create = (...blocks: typeof paragraph[]) =>
  EditorState.create({ doc: schema.node("doc", null, blocks), plugins: [codeHighlighting()] });
const tokens = (state: EditorState) =>
  highlightKey.getState(state)!.find().map(({ from, to }) => state.doc.textBetween(from, to));

describe("code decorations", () => {
  it("preserves UTF-16 offsets in multilingual and nested syntax", () => {
    const state = create(paragraph, code('const title = "课程 🎓";\nreturn 42', "js"));
    expect(tokens(state)).toEqual(expect.arrayContaining(["const", '"课程 🎓"', "return", "42"]));
    expect(state.doc.textContent).toBe('Introconst title = "课程 🎓";\nreturn 42');
  });

  it("reuses decorations for selection changes and moves them with unchanged blocks", () => {
    const state = create(paragraph, code("const count = 20;", "javascript"));
    const selected = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 3)));
    expect(highlightKey.getState(selected)).toBe(highlightKey.getState(state));
    const shifted = state.apply(state.tr.insertText("Prefix ", 1));
    expect(tokens(shifted)).toEqual(tokens(state));
    expect(highlightKey.getState(shifted)!.find()[0].from).toBe(highlightKey.getState(state)!.find()[0].from + 7);
  });

  it("recolors a changed block without losing another and drops deleted ranges", () => {
    const state = create(code("let a = 1;", "js"), code("def greet():\n    pass", "python"));
    const edited = state.apply(state.tr.insertText("const", 1, 4));
    expect(tokens(edited)).toEqual(expect.arrayContaining(["const", "def", "pass"]));
    expect(tokens(edited)).not.toContain("let");
    const removed = edited.apply(edited.tr.delete(0, edited.doc.child(0).nodeSize));
    expect(tokens(removed)).not.toContain("const");
    expect(tokens(removed)).toContain("def");
  });

  it("accepts empty, auto-detected and unregistered languages", () => {
    expect(tokens(create(paragraph, code("")))).toEqual([]);
    const source = "function sample() { return 42; }";
    expect(tokens(create(code(source, "unknown-language")))).toEqual(tokens(create(code(source))));
  });
});
