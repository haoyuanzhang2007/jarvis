import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { history, undo, redo, undoDepth } from "@tiptap/pm/history";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { describe, expect, it } from "vitest";
import { BlockIds } from "./extensions/block-ids";
import { TabSet } from "./extensions/tabs";
import {
  blockCompositionPlugin,
  committedDocument,
  deleteBlockInput,
  startBlockComposition,
  finishBlockComposition,
  replaceBlockInput,
} from "./block-composition";
import { ListSelection } from "./list-selection";
import { documentRows, MarqueeRows } from "./marquee-rows";

const schema = getSchema([StarterKit, TaskItem.configure({ nested: true }), TaskList, BlockIds, TabSet]);
const p = (s: string) => schema.node("paragraph", { id: s }, schema.text(s, [schema.mark("bold")]));
const doc = schema.node("doc", null, [
  p("首"),
  p("段"),
  schema.node(
    "orderedList",
    { id: "ol", start: 5 },
    [..."甲乙丙"].map((t) => schema.node("listItem", null, p(t))),
  ),
  p("文"),
  schema.node(
    "taskList",
    { id: "todo" },
    [..."丁戊己"].map((t) => schema.node("taskItem", { checked: t === "己" }, p(t))),
  ),
  p("尾"),
]);
const rows = documentRows(doc);
function simulate(a: number, b: number, list = false) {
  const selection = list
    ? ListSelection.rows(
        doc.resolve(rows[a].from),
        doc.resolve(rows[a].from).index(),
        doc.resolve(rows[b].from).index(),
      )
    : a > b
      ? MarqueeRows.between(doc, rows[a].to, rows[b].from)
      : MarqueeRows.between(doc, rows[a].from, rows[b].to);
  let state = EditorState.create({ doc, selection, plugins: [history(), blockCompositionPlugin()] });
  const dispatch = (tr: Transaction) => {
    state = state.apply(tr);
    state.doc.check();
  };
  const expected =
    doc.textContent.slice(0, Math.min(a, b)) + "新词" + doc.textContent.slice(Math.max(a, b) + 1);
  const typed = replaceBlockInput(state, "新词")!;
  expect(typed.doc.textContent).toBe(expected);
  dispatch(startBlockComposition(state)!);
  expect(committedDocument(state).eq(doc)).toBe(true);
  expect(startBlockComposition(state)).toBeNull();
  const input = (text: string) => {
    const { $from } = state.selection;
    dispatch(state.tr.insertText(text, $from.start(), $from.end()).setMeta("composition", 1));
    expect(committedDocument(state).eq(doc)).toBe(true);
    expect(undoDepth(state)).toBe(0);
  };
  const finish = () =>
    finishBlockComposition({
      get state() {
        return state;
      },
      dispatch,
    } as unknown as EditorView);
  return {
    get state() {
      return state;
    },
    input,
    finish,
    dispatch,
    expected,
  };
}

describe("composition spanning partial lists", () => {
  for (const [a, b, list] of [
    [1, 3, false],
    [5, 3, false],
    [3, 7, false],
    [7, 4, false],
    [4, 3, false],
    [6, 7, true],
    [3, 3, true],
  ] as const) {
    it("protects " + a + " to " + b + " through cancel, commit, undo and redo", () => {
      const cancel = simulate(a, b, list);
      cancel.input("x");
      cancel.input("xin'ci");
      cancel.input("");
      cancel.finish();
      expect(cancel.state.doc.eq(doc)).toBe(true);
      expect(undoDepth(cancel.state)).toBe(0);
      expect(cancel.state.selection.anchor > cancel.state.selection.head).toBe(a > b);
      const c = simulate(a, b, list);
      c.input("x");
      c.input("xin'ci");
      c.input("新词");
      c.finish();
      expect(c.state.doc.textContent).toBe(c.expected);
      expect(c.state.doc.firstChild).toBe(doc.firstChild);
      expect(c.state.doc.lastChild).toBe(doc.lastChild);
      expect(c.state.selection).toBeInstanceOf(TextSelection);
      expect(c.state.selection.$head.parent.textContent).toBe("新词");
      expect(c.state.selection.$head.parentOffset).toBe(2);
      expect(c.state.selection.$head.parent.firstChild?.marks).toEqual([]);
      expect(undoDepth(c.state)).toBe(1);
      expect(undo(c.state, c.dispatch)).toBe(true);
      expect(c.state.doc.eq(doc)).toBe(true);
      expect(redo(c.state, c.dispatch)).toBe(true);
      expect(c.state.doc.textContent).toBe(c.expected);
      expect(c.state.doc.textContent).not.toContain("xin");
    });
  }
  for (const [start, end] of [[2, 3], [3, 5], [6, 7]] as const) {
    it("survives WebKit recreating the marked paragraph at row " + start, () => {
      const c = simulate(start, end);
      c.input("xin'ci");
      const point = c.state.selection.$from;
      const at = point.before();
      // A native deleteCompositionText may remove <p> in its entirety.
      // WebKit recreates an unadorned paragraph under the same list item.
      const tr = c.state.tr.replaceWith(at, point.after(), schema.node("paragraph"));
      c.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).setMeta("composition", 1));
      expect(committedDocument(c.state).eq(doc)).toBe(true);
      c.input("新词");
      c.finish();
      expect(c.state.doc.textContent).toBe(c.expected);
      expect(undoDepth(c.state)).toBe(1);
      expect(undo(c.state, c.dispatch)).toBe(true);
      expect(c.state.doc.eq(doc)).toBe(true);
    });
  }

  it("keeps a caret outside marked list text and never commits the guard", () => {
    for (const candidate of ["", "你好", "\u200b你好"]) {
      const c = simulate(3, 2);
      const start = c.state.selection.from;
      expect(c.state.selection.$from.parentOffset).toBe(1);
      c.dispatch(c.state.tr.insertText("ni'hao").setMeta("composition", 3));
      const end = c.state.selection.$from.end();
      expect(committedDocument(c.state).eq(doc)).toBe(true);
      c.dispatch(c.state.tr.delete(start, end).setMeta("composition", 3));
      expect(c.state.selection.$from.parent.textContent).toBe("\u200b");
      if (candidate) c.dispatch(c.state.tr.insertText(candidate).setMeta("composition", 3));
      c.finish();
      expect(c.state.doc.textContent).toBe(candidate ? "首段" + candidate + "丙文丁戊己尾" : doc.textContent);
      expect(undoDepth(c.state)).toBe(candidate ? 1 : 0);
    }
  });

  it("separates a native delete following composition from recent edits", () => {
    const c = simulate(5, 3);
    c.input("n");
    c.input("");
    c.finish();
    // Mimic a previous edit to a nearby block inside the history delay.
    c.dispatch(c.state.tr.insertText("！", 2));
    const original = c.state.doc;
    c.dispatch(deleteBlockInput(c.state)!);
    expect(c.state.doc.textContent).toBe("首！段甲丁戊己尾");
    expect(deleteBlockInput(c.state)).toBeNull();
    expect(undoDepth(c.state)).toBe(2);
    expect(undo(c.state, c.dispatch)).toBe(true);
    expect(c.state.doc.eq(original)).toBe(true);
  });

  it("continues ordered numbering and keeps a checked task outside the selection", () => {
    const c = simulate(3, 1);
    c.input("新词");
    c.finish();
    expect(c.state.doc.child(2).attrs.start).toBe(7);
    expect(c.state.doc.child(2).firstChild?.textContent).toBe("丙");
    expect(c.state.doc.child(4).lastChild?.attrs.checked).toBe(true);
  });
});

describe("mixed selections with non-prose content", () => {
  const panel = (label: string) => schema.node("tabPanel", { tabId: label, label }, p(label));
  const tabs = schema.node("tabSet", { id: "tabs" }, [panel("当前"), panel("另一页")]);
  const code = schema.node("codeBlock", null, schema.text("example"));
  const quote = schema.node("blockquote", null, p("引文"));
  const item = (label: string) => schema.node("listItem", null, p(label));
  const list = schema.node("bulletList", null, [
    item("开头"),
    schema.node("listItem", null, [p("中间"), tabs]),
    item("结尾"),
  ]);
  for (const block of [tabs, code, quote, list]) {
    it("preserves " + block.type.name + " on typing and IME confirm, with one explicit delete", () => {
      const source = schema.node("doc", null, [p("头"), p("段落"), block, p("尾")]);
      const selection = MarqueeRows.between(
        source,
        source.content.size - source.lastChild!.nodeSize,
        source.firstChild!.nodeSize,
      );
      let state = EditorState.create({
        doc: source,
        selection,
        plugins: [history(), blockCompositionPlugin()],
      });
      const dispatch = (tr: Transaction) => {
        state = state.apply(tr);
        state.doc.check();
      };
      dispatch(replaceBlockInput(state, "a")!);
      expect(state.doc.eq(source)).toBe(true);
      for (const value of ["", "你好"]) {
        dispatch(startBlockComposition(state)!);
        const { $from } = state.selection;
        dispatch(state.tr.insertText(value, $from.start(), $from.end()).setMeta("composition", 7));
        expect(committedDocument(state).eq(source)).toBe(true);
        finishBlockComposition({
          get state() {
            return state;
          },
          dispatch,
        } as unknown as EditorView);
        expect(state.doc.eq(source)).toBe(true);
        expect(state.selection.eq(selection)).toBe(true);
        expect(undoDepth(state)).toBe(0);
      }
      dispatch(deleteBlockInput(state)!);
      expect(state.doc.textContent).toBe("头尾");
      expect(undo(state, dispatch)).toBe(true);
      expect(state.doc.eq(source)).toBe(true);
    });
  }

  it("keeps an unselected container editable inside its own panel", () => {
    const first = p("甲"),
      second = p("乙");
    const source = schema.node(
      "doc",
      null,
      schema.node("tabSet", null, schema.node("tabPanel", null, [first, second])),
    );
    const selection = MarqueeRows.between(source, 2, 2 + first.nodeSize + second.nodeSize);
    const state = EditorState.create({ doc: source, selection });
    const next = replaceBlockInput(state, "你好")!.doc;
    expect(next.textContent).toBe("你好");
    expect(next.firstChild?.type.name).toBe("tabSet");
    next.check();
  });
});
