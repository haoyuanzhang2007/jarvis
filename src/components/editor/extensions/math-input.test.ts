import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Mathematics } from "@tiptap/extension-mathematics";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { history, undo } from "@tiptap/pm/history";
import { describe, expect, it } from "vitest";
import { pasteEquation, continueAfterMath, atMathBoundary } from "./math-input";

const schema = getSchema([StarterKit, Mathematics]);
const paragraph = (value = "") =>
  schema.node("paragraph", null, value ? schema.text(value) : []);
const math = schema.node("blockMath", { latex: "x=2" });
const source = String.raw`\documentclass{article}
\begin{document}
$E=mc^2$
\end{document}`;
function view(nodes = [paragraph()], pos = 1) {
  const doc = schema.node("doc", null, nodes);
  let state = EditorState.create({
    doc,
    plugins: [history()],
    selection: TextSelection.create(doc, pos),
  });
  return {
    get state() {
      return state;
    },
    editable: true,
    composing: false,
    dispatch: (tr: Transaction) => {
      state = state.apply(tr);
    },
  } as EditorView;
}
describe("equation paste and cursor safety", () => {
  it("preserves both sides of a mid-paragraph paste and supports undo", () => {
    const editor = view([paragraph("beforeafter")], 7);
    expect(pasteEquation(editor, source)).toBe(true);
    const nodes = editor.state.doc.content.content;
    expect(nodes.map((n) => n.type.name)).toEqual([
      "paragraph",
      "blockMath",
      "paragraph",
    ]);
    expect(nodes[0].textContent).toBe("before");
    expect(nodes[2].textContent).toBe("after");
    expect(nodes[1].attrs.latex).toBe(source);
    expect(undo(editor.state, editor.dispatch)).toBe(true);
    expect(editor.state.doc.textContent).toBe("beforeafter");
  });
  it("does not treat a complete example pasted into a code block as a live document", () => {
    const editor = view([schema.node("codeBlock")]);
    expect(pasteEquation(editor, source)).toBe(false);
    expect(pasteEquation(view(), "The value is $12")).toBe(false);
  });
  it("keeps the next keystroke outside the saved formula", () => {
    const editor = view();
    const tr = editor.state.tr.replaceWith(0, 2, math);
    editor.dispatch(continueAfterMath(tr, 0));
    expect(editor.state.selection.empty).toBe(true);
    editor.dispatch(editor.state.tr.insertText("after"));
    expect(editor.state.doc.firstChild?.attrs.latex).toBe("x=2");
    expect(editor.state.doc.lastChild?.textContent).toBe("after");
  });
  it("keeps command arrows from selecting a block equation at either end", () => {
    const nodes = [paragraph("abc"), math, paragraph("xyz")];
    const cmd = (key: string, metaKey = true) =>
      ({ key, metaKey }) as KeyboardEvent;
    expect(atMathBoundary(view(nodes, 4), cmd("ArrowRight"))).toBe(true);
    expect(atMathBoundary(view(nodes, 7), cmd("ArrowLeft"))).toBe(true);
    expect(atMathBoundary(view(nodes, 3), cmd("ArrowRight"))).toBe(false);
    expect(atMathBoundary(view(nodes, 4), cmd("ArrowRight", false))).toBe(
      false,
    );
  });
});
