import { describe, expect, it } from "vitest";
import { Schema } from "@tiptap/pm/model";
import {
  EditorState,
  NodeSelection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { selectionSpans } from "./comment-selection";
import { prepareBlockAnchors } from "./extensions/block-ids";
import { commentRange } from "../discussions/comment-range";
import { liveTextSelection, syncPointerSelection } from "./live-selection";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      group: "block",
      content: "text*",
      attrs: { id: { default: null } },
    },
    text: {},
  },
});
const doc = schema.node(
  "doc",
  null,
  ["Report the total.", "Morning count."].map((text, i) =>
    schema.node("paragraph", { id: "line" + i }, [schema.text(text)]),
  ),
);
const start = doc.child(0).nodeSize + 1;
function fixture(from: number, to: number, focus = true, otherView = false) {
  const own = {};
  const live = {
    anchorNode: own,
    anchorOffset: from,
    focusNode: otherView ? {} : own,
    focusOffset: to,
  };
  return {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, 7) }),
    dom: {
      ownerDocument: { getSelection: () => live },
      contains: (el: unknown) => el === own,
    },
    hasFocus: () => focus,
    posAtDOM: (_el: unknown, pos: number) => pos,
  } as unknown as EditorView;
}

describe("Fast comment shortcuts", () => {
  it.each([
    [start, start + 7],
    [start + 7, start],
  ])(
    "takes the browser's current range %i to %i before selectionchange",
    (anchor, head) => {
      const view = fixture(anchor, head);
      const current = liveTextSelection(view);
      expect(current.anchor).toBe(anchor);
      expect(current.head).toBe(head);
      expect(selectionSpans(doc, current.from, current.to).spans).toEqual([
        { blockId: "line1", from: 0, to: 7, quote: "Morning" },
      ]);
      expect(view.state.selection.head).toBe(7);
    },
  );

  it("moves an empty selection to the newly clicked block", () => {
    const cursor = liveTextSelection(fixture(start + 2, start + 2));
    expect(cursor.empty).toBe(true);
    expect(cursor.$from.node(1).attrs.id).toBe("line1");
  });

  it("ignores another editor, an unfocused toolbar and unmapped offsets", () => {
    for (const view of [
      fixture(1, 7, false),
      fixture(1, 7, true, true),
      fixture(-1, 3),
      fixture(1, 999),
    ]) {
      expect(liveTextSelection(view)).toBe(view.state.selection);
    }
  });

  it("preserves an explicit node selection", () => {
    const view = fixture(start, start + 7);
    const state = EditorState.create({
      doc,
      selection: NodeSelection.create(doc, 0),
    });
    expect(liveTextSelection({ ...view, state } as EditorView)).toBe(
      state.selection,
    );
  });
});

describe("first key after a pointer selection", () => {
  function editable(anchor: number, head: number) {
    const view = fixture(anchor, head);
    const applied: Transaction[] = [];
    const editor = Object.assign(view, {
      editable: true,
      composing: false,
      dispatch: (tr: Transaction) => applied.push(tr),
    });
    return { editor, applied };
  }

  it("uses the clicked paragraph for Enter without adding an undo step", () => {
    const { editor, applied } = editable(start + 2, start + 2);
    syncPointerSelection(editor, editor.state.selection);
    expect(applied).toHaveLength(1);
    const tr = applied[0];
    expect(tr.docChanged).toBe(false);
    expect(tr.getMeta("addToHistory")).toBe(false);
    const state = editor.state.apply(tr);
    const split = state.tr.split(state.selection.from);
    expect(split.doc.child(0).eq(doc.child(0))).toBe(true);
    expect(split.doc.child(1).textContent).toBe("Mo");
    expect(split.doc.child(2).textContent).toBe("rning count.");
  });

  it("keeps a backward drag and ignores a current, composing or superseded selection", () => {
    const { editor, applied } = editable(start + 7, start);
    syncPointerSelection(editor, editor.state.selection);
    expect(applied[0].selection.anchor).toBe(start + 7);
    expect(applied[0].selection.head).toBe(start);
    syncPointerSelection(editor, TextSelection.create(doc, 3));
    editor.composing = true;
    syncPointerSelection(editor, editor.state.selection);
    expect(applied).toHaveLength(1);
    const unchanged = editable(7, 7);
    syncPointerSelection(unchanged.editor, unchanged.editor.state.selection);
    expect(unchanged.applied).toHaveLength(0);
  });
});

describe("comments before the first edit", () => {
  it("addresses every selected block and keeps the anchor and head of a reverse selection", () => {
    const first = schema.node("paragraph", null, [schema.text("在空行输入")]);
    const legacy = schema.node("doc", null, [first, doc.firstChild!, first]);
    const end = legacy.content.size - 1;
    const state = EditorState.create({
      doc: legacy,
      selection: TextSelection.create(legacy, end, 1),
    });
    const tr = prepareBlockAnchors(state.tr);
    expect(tr.getMeta("addToHistory")).toBe(false);
    expect(tr.selection.anchor).toBe(end);
    expect(tr.selection.head).toBe(1);
    expect(tr.doc.textContent).toBe(legacy.textContent);
    expect(tr.doc.child(1).attrs.id).toBe("line0");
    const { spans } = selectionSpans(tr.doc, 1, end);
    expect(spans.map((s) => s.quote)).toEqual(["在空行输入", "Report the total.", "在空行输入"]);
    expect(new Set(spans.map((s) => s.blockId)).size).toBe(3);
    expect(commentRange({ spans })).toMatchObject({
      blockId: tr.doc.firstChild!.attrs.id, quote: "在空行输入", from: 0, to: 5,
    });
    const reopened = EditorState.create({ doc: schema.nodeFromJSON(tr.doc.toJSON()) });
    expect(prepareBlockAnchors(reopened.tr).docChanged).toBe(false);
    expect(selectionSpans(reopened.doc, 1, end).spans).toEqual(spans);
  });

  it("does not turn a page-only comment into a malformed block comment", () => {
    const legacy = schema.node("paragraph");
    expect(commentRange({ blockId: legacy.attrs.id }).blockId).toBeUndefined();
    expect(prepareBlockAnchors(EditorState.create({ doc }).tr).steps).toHaveLength(0);
  });
});
