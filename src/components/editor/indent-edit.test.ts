import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { history, undo, redo } from "@tiptap/pm/history";
import { describe, expect, it } from "vitest";
import { BlockIds } from "./extensions/block-ids";
import { turnBlock } from "./turn-block";
import { IndentGroup } from "./extensions/indent-group";
import { indentBlocks, exitIndent } from "./indent-edit";
import { selectedBlocks, editBlocks } from "./block-commands";
import { blocksToMarkdown, markdownToTipTap } from "@/lib/markdown";
import { docToMarkdownFidelity } from "@/lib/markdown-fidelity";
import { docToHtml } from "@/lib/serialize";
import { blocksToHtml } from "@/lib/html-export";
import { prosemirrorToText } from "@/lib/blocks";

const schema = getSchema([StarterKit, BlockIds, IndentGroup]);
const p = (s: string) =>
  schema.node(
    "paragraph",
    { id: s || "empty" },
    s ? schema.text(s, [schema.mark("bold")]) : [],
  );
const base = schema.node(
  "doc",
  null,
  ["First", "Second", "Third", "Last"].map(p),
);
function start(doc = base, index = 1, offset = 1) {
  const from = doc.resolve(0).posAtIndex(index, 0) + 1 + offset;
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, from),
    plugins: [history()],
  });
}
const move = (state: EditorState, lift = false) =>
  state.apply(indentBlocks(state, lift)!);

describe("desktop Tab nesting", () => {
  it.each([0, -2])(
    "excludes line-break boundaries when styling only the children (start %i)",
    (offset) => {
      const parent = p("Scope QA 1224");
      const first = p("Child QA 1224"),
        second = p("Note QA 1224");
      const group = schema.node("indentGroup", { id: "section" }, [
        parent,
        first,
        second,
      ]);
      const doc = schema.node("doc", null, [p("H"), group, p("")]);
      const start = doc.child(0).nodeSize + parent.nodeSize + 2;
      const end = start + first.nodeSize + second.nodeSize - 2;
      const state = EditorState.create({
        doc,
        selection: TextSelection.create(doc, end, start + offset),
      });
      const tr = state.tr;
      expect(turnBlock(tr, 6)).toBe(true);
      const next = state.apply(tr);
      next.doc.check();
      expect(next.doc.child(1).type.name).toBe("indentGroup");
      expect(next.doc.child(1).child(0).textContent).toBe(parent.textContent);
      expect(next.doc.child(1).child(1).type.name).toBe("orderedList");
      expect(next.doc.child(1).child(1).childCount).toBe(2);
      expect(next.selection.$from.parent.textContent).toBe(first.textContent);
      expect(next.selection.$to.parent.textContent).toBe(second.textContent);
    },
  );
  it("preserves a parent and its indented rows when all three are converted", () => {
    const group = schema.node("indentGroup", { id: "g" }, [
      p("Title"),
      p("First"),
      p("Last"),
    ]);
    const doc = schema.node("doc", null, [group, p("Keep")]);
    const tr = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 2, group.nodeSize + 1),
    }).tr;
    expect(turnBlock(tr, 5)).toBe(true);
    tr.doc.check();
    expect(tr.doc.firstChild?.type.name).toBe("indentGroup");
    expect(tr.doc.firstChild?.child(0).childCount).toBe(1);
    expect(tr.doc.firstChild?.child(1).childCount).toBe(2);
    expect(tr.doc.child(1).eq(doc.child(1))).toBe(true);
    expect(tr.selection.$to.parent.textContent).toBe("Last");
  });
  it("retains the caret, child marks, parent anchor and one-step history", () => {
    const initial = start();
    let state = move(initial);
    const nested = state.doc;
    nested.check();
    expect(nested.firstChild?.type.name).toBe("indentGroup");
    expect(nested.firstChild?.attrs.id).toBe("First");
    expect(nested.firstChild?.child(1).eq(base.child(1))).toBe(true);
    expect(state.selection.$from.parent.textContent).toBe("Second");
    expect(state.selection.$from.parentOffset).toBe(1);
    expect(move(state, true).doc.eq(base)).toBe(true);
    expect(undo(state, (tr) => (state = state.apply(tr)))).toBe(true);
    expect(state.doc.eq(base)).toBe(true);
    expect(redo(state, (tr) => (state = state.apply(tr)))).toBe(true);
    expect(state.doc.eq(nested)).toBe(true);
  });
  it("moves, duplicates or removes the whole group from the parent and only the child from inside it", () => {
    let state = move(start());
    const inner = selectedBlocks(state)!;
    expect(inner.nodes).toEqual([base.child(1)]);
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 3)),
    );
    const group = selectedBlocks(state)!;
    expect(group.nodes[0].type.name).toBe("indentGroup");
    expect(
      editBlocks(state, group, "delete")?.transaction.doc.textContent,
    ).toBe("ThirdLast");
    expect(
      editBlocks(state, group, "duplicate")?.transaction.doc.textContent,
    ).toBe("FirstSecondFirstSecondThirdLast");
    expect(editBlocks(state, group, "down")?.transaction.doc.textContent).toBe(
      "ThirdFirstSecondLast",
    );
  });
  it("keeps following siblings in order when a middle row is lifted", () => {
    const initial = start();
    const joined = initial.apply(
      indentBlocks(initial, false, { anchorId: "Second", headId: "Last" })!,
    );
    const shifted = move(joined, true);
    expect(shifted.doc.textContent).toBe(base.textContent);
    expect(shifted.doc.childCount).toBe(2);
    expect(shifted.doc.child(1).attrs.id).toBe("Second");
    expect(shifted.doc.child(1).child(1).attrs.id).toBe("Third");
    expect(shifted.selection.$from.parent.textContent).toBe("Second");
    expect(shifted.selection.$from.parentOffset).toBe(1);
  });
  it("supports successively deeper nesting but never under an empty or missing parent", () => {
    const nested = move(start());
    const more = move(start(nested.doc, 1));
    const deep = move(more);
    expect(deep.selection.$from.parent.textContent).toBe("Third");
    expect(deep.selection.$from.depth).toBe(3);
    expect(move(deep, true).doc.eq(more.doc)).toBe(true);
    expect(indentBlocks(start(base, 0), false)).toBeNull();
    expect(
      indentBlocks(start(schema.node("doc", null, [p(""), p("Body")])), false),
    ).toBeNull();
  });
  it("keeps local nesting inside an enclosing quote instead of moving the whole quote", () => {
    const quote = schema.node("blockquote", null, [p("A"), p("B"), p("C")]);
    const doc = schema.node("doc", null, [p("Intro"), quote]);
    const from = doc.firstChild!.nodeSize + 1 + quote.firstChild!.nodeSize + 1;
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, from),
    });
    const next = move(state);
    expect(next.doc.childCount).toBe(2);
    expect(next.doc.child(1).child(0).type.name).toBe("indentGroup");
    expect(move(next, true).doc.eq(doc)).toBe(true);
    const lifted = move(state, true);
    expect(lifted.doc.child(1).type.name).toBe("blockquote");
    expect(lifted.doc.child(1).textContent).toBe("A");
    expect(lifted.doc.child(2).textContent).toBe("BC");
    expect(lifted.selection.$from.parent.textContent).toBe("B");
    lifted.doc.check();
  });
  it("lifts with Backspace at the start or Enter on an empty line", () => {
    const nested = move(start(base, 1, 0));
    expect(exitIndent(nested, "Backspace")?.doc.eq(base)).toBe(true);
    const doc = schema.node("doc", null, [p("Parent"), p("")]);
    expect(exitIndent(move(start(doc, 1, 0)), "Enter")?.doc.eq(doc)).toBe(true);
    expect(exitIndent(move(start()), "Backspace")).toBeNull();
  });
  it("preserves levels through both Markdown writers and marks the HTML container", () => {
    const doc = move(move(start(move(start()).doc, 1))).doc.toJSON();
    for (const md of [
      blocksToMarkdown(doc.content),
      docToMarkdownFidelity(doc),
    ]) {
      const parsed = markdownToTipTap(md);
      expect(parsed[0].type).toBe("indentGroup");
      expect(parsed[0].content?.[1].type).toBe("indentGroup");
      expect(prosemirrorToText({ content: parsed })).toEqual(
        "First\nSecond\nThird\nLast",
      );
    }
    for (const html of [blocksToHtml(doc.content), docToHtml(doc)])
      expect(html).toContain("data-indent-group");
  });
});
