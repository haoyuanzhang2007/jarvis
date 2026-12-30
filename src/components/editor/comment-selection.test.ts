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
import { clipboardSelectionHandlers, liveTextSelection, selectionBeforeKey, syncNativeSelection } from "./live-selection";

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

describe("first key after a native selection", () => {
  function editable(anchor: number, head: number) {
    const view = fixture(anchor, head);
    const applied: Transaction[] = [];
    const editor = Object.assign(view, {
      editable: true,
      composing: false,
      dispatch: (tr: Transaction) => { applied.push(tr); },
    });
    return { editor, applied };
  }

  it("uses the clicked paragraph for Enter without adding an undo step", () => {
    const { editor, applied } = editable(start + 2, start + 2);
    syncNativeSelection(editor, editor.state.selection, "pointer");
    expect(applied).toHaveLength(1);
    const tr = applied[0];
    expect(tr.getMeta("pointer")).toBe(true);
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
    syncNativeSelection(editor, editor.state.selection, "pointer");
    expect(applied[0].selection.anchor).toBe(start + 7);
    expect(applied[0].selection.head).toBe(start);
    syncNativeSelection(editor, TextSelection.create(doc, 3), "pointer");
    editor.composing = true;
    syncNativeSelection(editor, editor.state.selection, "pointer");
    expect(applied).toHaveLength(1);
    const unchanged = editable(7, 7);
    syncNativeSelection(unchanged.editor, unchanged.editor.state.selection, "pointer");
    expect(unchanged.applied).toHaveLength(0);
  });

  const key = (key: string, attrs = {}) => ({ key, ...attrs }) as KeyboardEvent;
  it.each(["copy", "cut"] as const)("reads a reversed native range before %s without keydown", type => {
    const { editor, applied } = editable(start + 4, 3);
    editor.state = EditorState.create({ doc, selection: TextSelection.create(doc, start + 3, 3) });
    editor.dispatch = (tr) => {
      applied.push(tr);
      editor.state = editor.state.apply(tr);
    };
    const pending = { current: selectionBeforeKey(editor, key("ArrowLeft"), null) };
    const handlers = clipboardSelectionHandlers(pending, view =>
      view.state.selection.anchor === start + 4 && view.state.selection.head === 3);
    expect(handlers[type](editor, { type } as ClipboardEvent)).toBe(true);
    expect(pending.current).toBeNull();
    expect(applied).toHaveLength(1);
    expect(applied[0].getMeta("addToHistory")).toBe(false);
  });

  it("targets paste at the new caret and leaves the actual insert to the normal parser", () => {
    const { editor, applied } = editable(start + 2, start + 2);
    editor.state = EditorState.create({ doc, selection: TextSelection.create(doc, 2, start + 2) });
    const handlers = clipboardSelectionHandlers({ current: null }, () => true);
    expect(handlers.paste(editor, { type: "paste", defaultPrevented: true } as ClipboardEvent)).toBe(false);
    expect(applied).toHaveLength(0);
    expect(handlers.paste(editor, { type: "paste" } as ClipboardEvent)).toBe(false);
    expect(applied[0].selection.empty).toBe(true);
    expect(applied[0].selection.from).toBe(start + 2);
    expect(applied[0].docChanged).toBe(false);
  });

  it("never replaces a node selection with its hidden DOM caret during a clipboard command", () => {
    const { editor, applied } = editable(start, start);
    editor.state = EditorState.create({ doc, selection: NodeSelection.create(doc, 0) });
    const handlers = clipboardSelectionHandlers({ current: null });
    expect(handlers.cut(editor, { type: "cut" } as ClipboardEvent)).toBe(false);
    expect(applied).toHaveLength(0);
  });

  it.each(["ArrowDown", "ArrowLeft", "End", "PageUp"])(
    "collapses the old cross-paragraph range after %s before Enter consumes it", name => {
      const end = doc.content.size - 1;
      const { editor, applied } = editable(end, end);
      editor.state = EditorState.create({ doc, selection: TextSelection.create(doc, 4, start + 3) });
      const pending = selectionBeforeKey(editor, key(name), null);
      expect(selectionBeforeKey(editor, key("Meta"), pending)).toBe(pending);
      expect(applied).toHaveLength(0);
      expect(selectionBeforeKey(editor, key("Enter"), pending)).toBeNull();
      expect(applied).toHaveLength(1);
      expect(applied[0].getMeta("pointer")).toBeUndefined();
      expect(applied[0].getMeta("addToHistory")).toBe(false);
      const state = editor.state.apply(applied[0]);
      expect(state.selection.from).toBe(end);
      expect(state.selection.empty).toBe(true);
      expect(state.tr.split(state.selection.from).doc.textContent).toBe(doc.textContent);
    },
  );

  it("keeps a reverse keyboard range for copy and skips IME or a newer selection", () => {
    const { editor, applied } = editable(start + 3, 4);
    const before = selectionBeforeKey(editor, key("ArrowUp", { shiftKey: true }), null);
    selectionBeforeKey(editor, key("c", { metaKey: true }), before);
    expect(applied[0].selection.anchor).toBe(start + 3);
    expect(applied[0].selection.head).toBe(4);
    for (const flags of [{ isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }]) {
      expect(selectionBeforeKey(editor, key("Enter", flags), before)).toBeNull();
    }
    editor.state = editor.state.apply(editor.state.tr.setSelection(TextSelection.create(doc, 5)));
    selectionBeforeKey(editor, key("Backspace"), before);
    expect(applied).toHaveLength(1);
    expect(selectionBeforeKey(editor, key("Enter"), null)).toBeNull();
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
