import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { history, undo, redo } from "@tiptap/pm/history";
import { describe, expect, it } from "vitest";
import { codeFencePlugin, codeReturn, indentCode } from "./code-edit";

const schema = getSchema([StarterKit]);
function code(text: string, anchor = text.length, head = anchor) {
  const node = schema.node("codeBlock", { language: "python" }, text ? schema.text(text) : []);
  const doc = schema.node("doc", null, [node, schema.node("paragraph")]);
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, 1 + anchor, 1 + head),
    plugins: [history(), codeFencePlugin()],
  });
}
describe("code editing", () => {
  it("indents the whole line and leaves a mid-line caret beside the same character", () => {
    let state = code("123", 2);
    state = state.apply(indentCode(state, false)!);
    expect(state.selection.from).toBe(4);
    state = state.apply(state.tr.insertText("4"));
    expect(state.doc.firstChild?.textContent).toBe("\t1243");
    state = state.apply(codeReturn(state)!);
    expect(state.doc.firstChild?.textContent).toBe("\t124\n\t3");
    expect(state.doc.firstChild?.attrs.language).toBe("python");
    expect(state.selection.from).toBe(7);
  });

  it.each([[1, 6], [6, 1], [0, 0], [3, 3], [8, 8]])(
    "round trips directional selection %d to %d without indenting an excluded last row", (anchor, head) => {
      const initial = code("甲乙\n12\n丙丁", anchor, head);
      const indented = initial.apply(indentCode(initial, false)!);
      if (anchor !== head) expect(indented.doc.textContent).toBe("\t甲乙\n\t12\n丙丁");
      let state = indented.apply(indentCode(indented, true)!);
      expect(state.doc.eq(initial.doc)).toBe(true);
      expect(state.selection.eq(initial.selection)).toBe(true);
      undo(state, tr => { state = state.apply(tr); });
      expect(state.doc.eq(indented.doc)).toBe(true);
      redo(state, tr => { state = state.apply(tr); });
      expect(state.doc.eq(initial.doc)).toBe(true);
    },
  );

  it("only removes leading whitespace and clamps the caret at column zero", () => {
    const out = indentCode(code("   value = 3", 1), true)!;
    expect(out.doc.textContent).toBe("value = 3");
    expect(out.selection.from).toBe(1);
    expect(indentCode(code("a  b"), true)?.docChanged).toBe(false);
    expect(indentCode(code("\t"), true)?.doc.textContent).toBe("");
  });

  it("retains consecutive blank lines, spaces, and literal language names in ordinary code", () => {
    let state = code("  ts");
    for (let i = 0; i < 3; i++) state = state.apply(codeReturn(state)!);
    expect(state.doc.textContent).toBe("  ts\n  \n  \n  ");
    expect(state.selection.$from.parent.type.name).toBe("codeBlock");
    expect(codeReturn(code("ts"))!.doc.textContent).toBe("ts\n");
    expect(codeReturn(code("  abc", 3, 5))!.doc.textContent).toBe("  a\n  ");
  });

  it("leaves paragraphs and cross-block selections to the outer editor", () => {
    const initial = code("12");
    for (const start of [1, 5]) {
      const state = initial.apply(initial.tr.setSelection(TextSelection.create(initial.doc, start, 5)));
      expect(indentCode(state, false)).toBeNull();
      expect(codeReturn(state)).toBeNull();
    }
  });
});
