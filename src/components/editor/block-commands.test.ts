import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { history, undo } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { BlockIds, ensureBlockIds } from "./extensions/block-ids";
import { highlightBlocks } from "./extensions/block-highlights";
import { editBlocks, selectedBlocks, toggleCurrentBlock, toggleSelectedBlocks, type BlockAction } from "./block-commands";
import { WholeBlockSelection, wholeBlockSelection } from "./whole-block-selection";

const schema = getSchema([StarterKit, TaskList, TaskItem.configure({ nested: true }), BlockIds]);
const p = (id: string, label: string = id) =>
  schema.node("paragraph", { id }, label ? schema.text(label, [schema.mark("bold")]) : []);
const stateFor = (nodes: PMNode[], caret = 1) => {
  const doc = schema.node("doc", null, nodes);
  return EditorState.create({ doc, selection: TextSelection.create(doc, caret), plugins: [history()] });
};
const run = (state: EditorState, action: BlockAction, anchorId?: string, headId = anchorId) => {
  const blocks = selectedBlocks(state, anchorId && headId ? { anchorId, headId } : null)!;
  const result = state.apply(editBlocks(state, blocks, action)!.transaction);
  result.doc.check();
  return result;
};
const nestedTask = schema.node("taskItem", { checked: false }, [p("nested")]);
const firstTask = schema.node("taskItem", { checked: true }, [
  p("a"), schema.node("taskList", {}, [nestedTask]),
]);
const lastTask = schema.node("taskItem", { checked: false }, [p("last")]);
const tasks = schema.node("taskList", { id: "tasks" }, [firstTask, lastTask]);

describe("block editing commands", () => {
  it("checks the selected task list together without changing children, selection or adjacent text", () => {
    const start = stateFor([p("a1"), tasks, p("c")]);
    const range = { anchorId: "tasks", headId: "a1" };
    let state = start.apply(start.tr.setSelection(wholeBlockSelection(start, range)!));
    const toggle = () => state.apply(toggleSelectedBlocks(state, selectedBlocks(state, range)!)!);
    state = toggle();
    expect(state.selection).toBeInstanceOf(WholeBlockSelection);
    expect(state.doc.child(1).firstChild?.eq(firstTask)).toBe(true);
    expect(state.doc.child(1).lastChild?.attrs.checked).toBe(true);
    state = toggle();
    expect(state.doc.child(1).firstChild?.attrs.checked).toBe(false);
    expect(state.doc.child(1).lastChild?.attrs.checked).toBe(false);
    expect(state.doc.child(1).firstChild?.lastChild?.eq(firstTask.lastChild!)).toBe(true);
    expect(state.doc.textContent).toBe(start.doc.textContent);
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.child(1).lastChild?.attrs.checked).toBe(true);
    expect(toggleSelectedBlocks(start, selectedBlocks(start)!)).toBeNull();
  });

  it("highlights exactly the selected top-level nodes without changing stored content", () => {
    const state = stateFor([p("a"), tasks, p("c")]);
    const original = state.doc.toJSON();
    const selected = highlightBlocks(state.doc, ["tasks", "c"]);
    expect(selected.find().map(item => [item.from, item.to])).toEqual([
      [3, 3 + tasks.nodeSize], [3 + tasks.nodeSize, state.doc.content.size],
    ]);
    expect(highlightBlocks(state.doc, []).find()).toEqual([]);
    expect(state.doc.toJSON()).toEqual(original);
  });
  it("moves the caret with a block and undoes in one step", () => {
    const before = stateFor([p("a", "first"), p("b", "second line")], 3);
    const result = run(before, "down");
    expect(result.doc.textContent).toBe("second linefirst");
    expect(result.selection.$from.parentOffset).toBe(2);
    expect(result.selection.$from.parent.attrs.id).toBe("a");
    let after = result;
    expect(undo(result, tr => { after = result.apply(tr); })).toBe(true);
    expect(after.doc.eq(before.doc)).toBe(true);
  });
  it("moves or duplicates a reversed range, keeping marks and allocating independent anchors", () => {
    const state = stateFor([p("a"), p("b"), p("c")]);
    expect(run(state, "up", "c", "b").doc.textContent).toBe("bca");
    const copy = run(state, "duplicate", "c", "b");
    expect(copy.doc.textContent).toBe("abcbc");
    let seed = 0;
    const { doc } = ensureBlockIds(copy.doc, () => "copy" + ++seed);
    expect(doc.child(3).attrs.id).toBe("copy1");
    expect(doc.child(4).attrs.id).toBe("copy2");
    expect(doc.child(3).firstChild?.marks[0].type.name).toBe("bold");
    expect(doc.child(2).attrs.id).toBe("c");
  });
  it("handles a nested task together with its checkbox and children", () => {
    const state = stateFor([tasks], 3);
    const copy = run(state, "duplicate");
    expect(copy.doc.child(0).childCount).toBe(3);
    expect(copy.doc.child(0).child(1).eq(firstTask)).toBe(true);
    const moved = run(state, "down");
    expect(moved.doc.child(0).lastChild?.eq(firstTask)).toBe(true);
    expect(run(state, "delete").doc.textContent).toBe("last");
    const changed = state.apply(toggleCurrentBlock(state)!);
    expect(changed.doc.firstChild?.firstChild?.attrs.checked).toBe(false);
    expect(changed.doc.firstChild?.firstChild?.lastChild?.eq(firstTask.lastChild!)).toBe(true);
  });
  it("removes one selected block without deleting other lines and can clear the last block", () => {
    const state = stateFor([p("a"), p("b"), p("c")]);
    expect(run(state, "delete", "b").doc.textContent).toBe("ac");
    expect(run(state, "delete", "a", "c").doc.firstChild?.type.name).toBe("paragraph");
    expect(run(stateFor([p("a")]), "delete").doc.textContent).toBe("");
  });
  it("respects whole-node selections and does not also copy the next block", () => {
    const doc = schema.node("doc", null, [p("foo"), p("bar")]);
    const state = EditorState.create({ doc, selection: NodeSelection.create(doc, 0) });
    const copy = run(state, "duplicate");
    expect(copy.doc.textContent).toBe("foofoobar");
    expect(copy.selection.from).toBe(doc.firstChild?.nodeSize);
  });
  it("does not fall back to an unrelated block for stale or out-of-bounds targets", () => {
    const state = stateFor([p("a"), p("b")]);
    expect(selectedBlocks(state, { anchorId: "a", headId: "missing" })).toBeNull();
    expect(selectedBlocks(state, null, 700)).toBeNull();
    const run = selectedBlocks(state)!;
    expect(editBlocks(state, run, "up")).toBeNull();
    expect(editBlocks(stateFor([p("a"), p("new")]), run, "duplicate")).toBeNull();
  });
});
