import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { history, undo, undoDepth } from "@tiptap/pm/history";
import type { Node } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { BlockIds } from "./extensions/block-ids";
import { Toggle } from "./extensions/custom-blocks";
import { IndentGroup } from "./extensions/indent-group";
import { rowMotion, selectedBlocks } from "./block-commands";
import { moveRow } from "./move-row";

const schema = getSchema([StarterKit, TaskList, TaskItem.configure({ nested: true }), Toggle, IndentGroup, BlockIds]);
const p = (s: string) => schema.node("paragraph", null, schema.text(s, [schema.mark("bold")]));
const li = (s: string, ...children: Node[]) => schema.node("listItem", null, [p(s), ...children]);
const ul = (...items: Node[]) => schema.node("bulletList", null, items);
const ol = (start: number, ...items: Node[]) => schema.node("orderedList", { start }, items);
const toggle = (open: boolean, ...items: Node[]) => schema.node("toggle", { open, titleFirst: true }, items);

function at(children: Node[], title: string) {
  const doc = schema.node("doc", null, children);
  let point = -1;
  doc.descendants((node, pos) => { if (node.text === title) point = pos + 1; });
  return EditorState.create({ doc, plugins: [history()], selection: TextSelection.create(doc, point) });
}
const move = (state: EditorState, key: "up" | "down") => {
  const selection = selectedBlocks(state)!;
  const result = moveRow(state, selection, key)!;
  const next = state.apply(result.transaction);
  next.doc.check();
  expect(next.selection.$from.parent.eq(state.selection.$from.parent)).toBe(true);
  expect(next.selection.$from.parentOffset).toBe(state.selection.$from.parentOffset);
  expect(undoDepth(next)).toBe(undoDepth(state) + 1);
  expect(undo(next, tr => expect(next.apply(tr).doc.eq(state.doc)).toBe(true))).toBe(true);
  return next;
};

describe("vertical block movement", () => {
  it("enters the end or beginning of a neighboring subtree, then returns", () => {
    const list = ul(li("甲"), li("乙", ul(li("丙"))), li("丁"));
    const last = move(at([list], "丁"), "up");
    expect(last.doc.child(0).child(1).child(1).textContent).toBe("丙丁");
    expect(move(last, "down").doc.child(0).eq(list)).toBe(true);
    const first = move(at([list], "甲"), "down");
    expect(first.doc.child(0).child(0).child(1).textContent).toBe("甲丙");
    expect(move(first, "up").doc.child(0).eq(list)).toBe(true);
  });

  it("preserves numbering when moving across a paragraph in both directions", () => {
    for (const title of ["first", "line"]) {
      const start = at([p("line"), ol(4, li("first"), li("second"))], title);
      const key = title === "line" ? "down" : "up";
      const split = move(start, key);
      expect(split.doc.child(0).attrs.start).toBe(4);
      expect(split.doc.child(2).attrs.start).toBe(5);
      expect(move(split, key === "up" ? "down" : "up").doc.eq(start.doc)).toBe(true);
    }
    const start = at([ol(4, li("first"), li("second")), p("line")], "line");
    expect(move(move(start, "up"), "down").doc.eq(start.doc)).toBe(true);
  });

  it("never merges a deliberately restarted list", () => {
    const start = at([ol(1, li("first")), p("line"), ol(1, li("second"))], "line");
    const after = move(start, "down");
    expect(after.doc.childCount).toBe(3);
    expect(after.doc.child(1).attrs.start).toBe(1);
  });

  it("retains mixed markers and checkbox state across a list boundary", () => {
    const task = schema.node("taskList", null, schema.node("taskItem", { checked: true }, p("done")));
    const start = at([task, ul(li("B", ol(1, li("C"))))], "done");
    const nested = move(start, "down");
    expect(nested.doc.firstChild?.firstChild?.child(1).eq(task)).toBe(true);
    expect(move(nested, "up").doc.eq(start.doc)).toBe(true);
  });

  it("crosses closed toggles whole and moves through the open body without changing the title", () => {
    const start = at([toggle(true, p("A"), p("B")), toggle(false, p("closed"), p("hidden")), p("C")], "C");
    const crossed = move(start, "up");
    expect(crossed.doc.lastChild?.textContent).toBe("closedhidden");
    const nested = move(crossed, "up");
    expect(nested.doc.child(0).textContent).toBe("ABC");
    expect(move(move(nested, "down"), "down").doc.eq(start.doc)).toBe(true);
  });

  it("tracks only the moving items, and refuses stale rows and outer edges", () => {
    const start = at([ul(li("A"), li("B"), li("C"))], "A");
    const run = selectedBlocks(start)!;
    expect(moveRow(start, run, "up")).toBeNull();
    const result = moveRow(start, run, "down")!;
    expect(result.transaction.getMeta(rowMotion)).toEqual([{ from: 1, to: 6 }, { from: 6, to: 1 }]);
    expect(moveRow(start.apply(result.transaction), run, "down")).toBeNull();
  });
});
