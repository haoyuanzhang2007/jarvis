import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { TableKit } from "@tiptap/extension-table/kit";
import { history, undo, redo } from "@tiptap/pm/history";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { Node } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { BlockIds } from "./extensions/block-ids";
import { IndentGroup } from "./extensions/indent-group";
import { ListPresentation } from "./extensions/list-presentation";
import { indentBlocks, listTab } from "./indent-edit";
import { blocksToMarkdown, markdownToTipTap } from "@/lib/markdown";

const schema = getSchema([
  StarterKit,
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit,
  BlockIds,
  IndentGroup,
  ListPresentation,
]);
const p = (s: string, bold = false) =>
  schema.node(
    "paragraph",
    null,
    s ? schema.text(s, bold ? [schema.mark("bold")] : []) : [],
  );
function list(kind: string, ...titles: (string | Node)[]) {
  return schema.node(
    kind,
    { id: "anchor", start: 4 },
    titles.map((title) =>
      schema.node(
        kind === "taskList" ? "taskItem" : "listItem",
        {
          checked: title === "done",
          listFormat: title === "styled" ? "square" : null,
        },
        typeof title === "string" ? p(title) : title,
      ),
    ),
  );
}
function at(blocks: Node[], title: string, offset = title.length) {
  const doc = schema.node("doc", null, blocks);
  let from = -1;
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === title) from = pos + offset + 1;
  });
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, from),
    plugins: [history()],
  });
}
function tab(state: EditorState, lift = false) {
  const next = state.apply(listTab(state, lift)!);
  next.doc.check();
  schema.nodeFromJSON(next.doc.toJSON()).check();
  return next;
}

describe("list keyboard and block menu", () => {
  it.each([
    ["orderedList", "-", "bulletList"],
    ["bulletList", "[]", "taskList"],
    ["taskList", "5.", "orderedList"],
  ])("nests a different marker in a continued %s", (parent, marker, child) => {
    const base = list(parent, "root", marker, "after");
    const next = tab(at([base], marker));
    expect(next.selection.$from.node(-2).type.name).toBe(child);
    expect(next.selection.$from.depth).toBe(5);
    expect(next.doc.child(0).child(1).eq(base.child(2))).toBe(true);
    expect(next.doc.textContent).toBe("rootafter");
  });

  it.each([
    ["-", "bulletList"],
    ["+", "bulletList"],
    ["4)", "orderedList"],
    ["[x]", "taskList"],
  ])("finishes %s with Tab without typing spaces", (text, kind) => {
    const next = tab(at([p(text)], text));
    expect(next.doc.child(0).type.name).toBe(kind);
    expect(next.doc.textContent).toBe("");
    expect(next.selection.$from.depth).toBe(3);
    if (kind === "orderedList") expect(next.doc.child(0).attrs.start).toBe(4);
    if (kind === "taskList")
      expect(next.doc.child(0).child(0).attrs.checked).toBe(true);
    expect(listTab(next, false)?.docChanged).toBe(false);
  });

  it.each(["bulletList", "orderedList", "taskList"])(
    "moves %s with all children and exact cursor",
    (kind) => {
      const base = list(kind, "one", p("two", true), "done");
      const state = at([base], "two", 1);
      const nested = tab(state);
      expect(nested.selection.$from.depth).toBe(5);
      expect(nested.selection.$from.parentOffset).toBe(1);
      expect(nested.doc.child(0).attrs.id).toBe("anchor");
      expect(
        nested.doc.child(0).child(0).child(1).child(0).eq(base.child(1)),
      ).toBe(true);
      expect(tab(nested, true).doc.eq(state.doc)).toBe(true);
      const done = tab(at([nested.doc.child(0)], "done"));
      const deep = tab(done);
      expect(deep.selection.$from.depth).toBe(7);
      expect(deep.selection.$from.node(-1).attrs.checked).toBe(
        base.child(2).attrs.checked,
      );
      expect(tab(deep, true).doc.eq(done.doc)).toBe(true);
    },
  );

  it("combines redundant marker removal with the indent, undo and redo", () => {
    const initial = at([list("bulletList", "A", "- ", "C")], "- ");
    let state = tab(initial);
    const nested = state.doc;
    expect(state.selection.$from.depth).toBe(5);
    expect(state.selection.$from.parentOffset).toBe(0);
    expect(nested.textContent).toBe("AC");
    expect(
      undo(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.eq(initial.doc)).toBe(true);
    expect(
      redo(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.eq(nested)).toBe(true);
  });

  it("allows a new list to nest under the preceding title and come back as a list", () => {
    for (const block of [p("-"), list("bulletList", "")]) {
      const nested = tab(at([p("Title"), block], block.textContent));
      expect(nested.doc.child(0).type.name).toBe("indentGroup");
      expect(nested.selection.$from.depth).toBe(4);
      const lifted = tab(nested, true);
      expect(lifted.doc.child(1).type.name).toBe("bulletList");
      expect(lifted.selection.$from.depth).toBe(3);
    }
  });

  it("moves only the selected prefix under a heading, retaining subsequent numbering", () => {
    const next = tab(
      at(
        [
          schema.node("heading", null, schema.text("Title")),
          list("orderedList", "a", "b", "c"),
        ],
        "a",
      ),
    );
    expect(next.doc.child(0).child(1).textContent).toBe("a");
    expect(next.doc.child(1).textContent).toBe("bc");
    expect(next.doc.child(1).attrs.start).toBe(5);
    expect(next.selection.$from.parent.textContent).toBe("a");
  });

  it("keeps a lifted checkbox independent of the parent's text and keeps following children", () => {
    const rows = markdownToTipTap("- A\n  - [x] B\n  - [ ] child\n- D").map(
      (row) => schema.nodeFromJSON(row),
    );
    const original = at(rows, "B");
    const lifted = tab(original, true);
    expect(blocksToMarkdown(lifted.doc.toJSON().content)).toBe(
      "- A\n- [x] B\n  - [ ] child\n- D",
    );
    expect(lifted.selection.$from.parent.textContent).toBe("B");
    expect(lifted.selection.$from.parentOffset).toBe(1);
    expect(
      undo(lifted, (tr) => expect(tr.doc.eq(original.doc)).toBe(true)),
    ).toBe(true);
  });

  it.each([
    ["- A\n  4. B\n  5. child\n- D", "- A\n\n4. B\n  5. child\n\n- D"],
    ["4. A\n  - B\n  - child\n5. D", "4. A\n\n- B\n  - child\n\n5. D"],
    ["- A\n  4. first\n  5. B\n    - child\n- D", "- A\n  4. first\n\n5. B\n  - child\n\n- D"],
  ])("keeps both list styles when lifting out of %s", (input, expected) => {
    const rows = markdownToTipTap(input).map((node) => schema.nodeFromJSON(node));
    const original = at(rows, "B");
    const lifted = tab(original, true);
    expect(blocksToMarkdown(lifted.doc.toJSON().content)).toBe(expected);
    expect(lifted.selection.$from.parent.textContent).toBe("B");
    expect(lifted.selection.$from.parentOffset).toBe(1);
    expect(undo(lifted, (tr) => expect(tr.doc.eq(original.doc)).toBe(true))).toBe(true);
  });

  it("does not restart numbering when unlisting a middle row", () => {
    const lifted = tab(at([list("orderedList", "A", "B", "C")], "B"), true);
    expect(blocksToMarkdown(lifted.doc.toJSON().content)).toBe(
      "4. A\n\nB\n\n6. C",
    );
    expect(lifted.doc.firstChild?.attrs.id).toBe("anchor");
    expect(lifted.doc.lastChild?.attrs.id).toBeNull();
  });

  it("applies a menu command to its row, not a stale caret in the first item", () => {
    const base = list("bulletList", "a", "styled", "z");
    const state = at([base], "a");
    const pos = 1 + base.child(0).nodeSize;
    for (const before of [
      state,
      state.apply(state.tr.setSelection(NodeSelection.create(state.doc, pos))),
    ]) {
      const next = before.apply(indentBlocks(before, false, null, pos)!);
      expect(next.selection.$from.parent.textContent).toBe("styled");
      expect(next.selection.$from.node(-1).attrs.listFormat).toBe("square");
      expect(next.doc.child(0).child(1).eq(base.child(2))).toBe(true);
      expect(tab(next, true).doc.eq(state.doc)).toBe(true);
    }
  });

  it("keeps backward multi-item selections intact and excludes the following boundary", () => {
    const base = list("bulletList", "a", "bb", "cc", "d");
    const state = at([base], "bb", 0);
    const end = at([base], "d", 0).selection.from;
    const next = tab(
      state.apply(
        state.tr.setSelection(
          TextSelection.create(state.doc, end, state.selection.from),
        ),
      ),
    );
    expect(next.selection.anchor).toBeGreaterThan(next.selection.head);
    expect(next.doc.child(0).child(0).child(1).textContent).toBe("bbcc");
    expect(next.doc.child(0).lastChild?.textContent).toBe("d");
    expect(tab(next, true).doc.eq(state.doc)).toBe(true);
  });

  it("never interprets prose, formatting, code or a table cell as a marker", () => {
    const table = schema.node(
      "table",
      null,
      schema.node("tableRow", null, schema.node("tableCell", null, p("-"))),
    );
    for (const block of [
      p("text-"),
      p("-", true),
      schema.node("codeBlock", null, schema.text("-")),
      table,
    ]) {
      expect(listTab(at([block], block.textContent), false)).toBeNull();
    }
  });
});
