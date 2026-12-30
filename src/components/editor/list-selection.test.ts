import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { describe, expect, it, vi } from "vitest";
import { handleBlockKey, retainBlockSelection } from "./block-command-keys";
import { selectionHighlights } from "./extensions/block-highlights";
import { listTab } from "./indent-edit";
import { ListSelection, selectedItem } from "./list-selection";
import { turnBlock } from "./turn-block";

const schema = getSchema([StarterKit, TaskList, TaskItem.configure({ nested: true })]);
function session() {
  const doc = schema.node("doc", null, schema.node("bulletList", null,
    ["12", "34", "56"].map(title => schema.node("listItem", null,
      schema.node("paragraph", null, schema.text(title, [schema.mark("bold")]))))));
  const view = {
    editable: true,
    state: EditorState.create({ doc, plugins: [history()], selection: TextSelection.create(doc, 11) }),
    dispatch(tr: Transaction) { view.state = view.state.apply(tr); view.state.doc.check(); },
  } as unknown as EditorView;
  const paint = vi.fn();
  function key(key: string, options = {}) {
    const event = { key, preventDefault: vi.fn(), ...options } as unknown as KeyboardEvent;
    expect(handleBlockKey(view, event, null, paint, vi.fn())).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
  }
  function tab(lift = false) {
    const keep = selectedItem(view.state.selection);
    view.dispatch(listTab(view.state, lift)!);
    if (keep) retainBlockSelection(view, paint);
  }
  return { view, key, tab, paint };
}

describe("whole row keyboard editing", () => {
  it("moves the touched rows without converting a partial text span to whole blocks", () => {
    for (const [anchor, head] of [[10, 11], [16, 10], [10, 16]]) {
      const { view, key, paint } = session();
      const { doc } = view.state;
      const original = TextSelection.create(doc, anchor, head);
      view.dispatch(view.state.tr.setSelection(original));
      key("ArrowUp", { metaKey: true, shiftKey: true });
      expect(view.state.doc.textContent).toBe(head === 11 ? "341256" : "345612");
      expect(view.state.selection).toBeInstanceOf(TextSelection);
      expect(view.state.selection.anchor).toBe(anchor - 6);
      expect(view.state.selection.head).toBe(head - 6);
      key("ArrowDown", { metaKey: true, shiftKey: true });
      expect(view.state.doc.eq(doc)).toBe(true);
      expect(view.state.selection.eq(original)).toBe(true);
      expect(paint).not.toHaveBeenCalled();
    }
  });

  it("duplicates one row, indents the copy and resumes at the end of its title", () => {
    const { view, key, tab, paint } = session();
    key("d", { metaKey: true });
    tab();
    expect(paint).not.toHaveBeenCalled();
    expect(view.state.selection).toBeInstanceOf(NodeSelection);
    key("Enter", { shiftKey: true });
    key("Enter");
    view.dispatch(view.state.tr.insertText("5"));
    const list = view.state.doc.child(0);
    expect(list.childCount).toBe(3);
    expect(list.child(1).child(0).textContent).toBe("34");
    expect(list.child(1).child(1).textContent).toBe("345");
    expect(list.child(1).child(1).child(0).child(0).firstChild?.marks[0].type.name).toBe("bold");
    expect(list.child(2).textContent).toBe("56");
  });

  it("keeps task selection through checking and does not create an extra row on Enter", ({ onTestFinished }) => {
    const { view, key, paint } = session();
    // A task change also asks for the row to animate. Model a view with
    // no mounted row and verify the lookup follows the selected duplicate.
    vi.stubGlobal("Element", class {});
    onTestFinished(() => { vi.unstubAllGlobals(); });
    view.nodeDOM = vi.fn(() => null);
    key("d", { metaKey: true });
    const tr = view.state.tr;
    expect(turnBlock(tr, 4)).toBe(true);
    view.dispatch(tr);
    retainBlockSelection(view, paint);
    key("Enter", { metaKey: true });
    expect(view.state.selection).toBeInstanceOf(NodeSelection);
    expect(view.nodeDOM).toHaveBeenCalledExactlyOnceWith(view.state.selection.from);
    expect(view.state.doc.child(1).firstChild?.attrs.checked).toBe(true);
    key("Enter");
    expect(view.state.selection.$from.parentOffset).toBe(2);
    expect(view.state.doc.child(1).childCount).toBe(1);
  });

  it("navigates to children and parents and edits the parent before its children", () => {
    const { view, key, tab } = session();
    key("d", { metaKey: true });
    tab();
    const child = view.state.selection.from;
    key("ArrowUp");
    expect(view.state.selection.from).toBe(7);
    key("ArrowDown");
    expect(view.state.selection.from).toBe(child);
    key("ArrowUp");
    key("Enter");
    expect(view.state.selection.from).toBe(11);
  });

  it("extends both ways, indents all selected rows and restores deletion in one undo", () => {
    const { view, key, tab } = session();
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 7)));
    key("ArrowUp", { shiftKey: true });
    expect(view.state.selection).toBeInstanceOf(ListSelection);
    key("ArrowDown", { shiftKey: true });
    expect(view.state.selection).toBeInstanceOf(NodeSelection);
    key("ArrowDown", { shiftKey: true });
    tab();
    const { doc, selection } = view.state;
    expect(selection).toBeInstanceOf(ListSelection);
    expect(selectionHighlights(doc, selection).find()).toHaveLength(2);
    key("Backspace");
    expect(view.state.doc.textContent).toBe("12");
    expect(undo(view.state, tr => view.dispatch(tr))).toBe(true);
    expect(view.state.doc.eq(doc)).toBe(true);
  });
});
