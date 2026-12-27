import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { history, undo } from "@tiptap/pm/history";
import { describe, expect, it } from "vitest";
import { selectedBlocks } from "./block-commands";
import { turnBlock } from "./turn-block";
import { beginEquationDraft } from "@/lib/equation-editing";
import { equationBlock, finishEquationEdit, replaceEquationBlock } from "./turn-equation";
import {
  blockShortcut,
  blockTypeBindings,
  blockTypeDigit,
} from "@/lib/block-type-keys";
import { shortcutReference } from "@/lib/shortcut-reference";
import { readBody } from "@/lib/block-transfer";
import { lineTitle, replaceLineWithPage } from "@/lib/line-page";

const id = { default: null };
const list = { group: "block", content: "listItem+", attrs: { id } };
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    text: { group: "inline" },
    paragraph: { group: "block", content: "inline*", attrs: { id } },
    heading: {
      group: "block",
      content: "inline*",
      attrs: { id, level: { default: 1 }, toggleHeading: { default: null } },
    },
    codeBlock: {
      group: "block",
      content: "text*",
      code: true,
      marks: "",
      attrs: { id },
    },
    toggle: {
      group: "block",
      content: "block+",
      attrs: { id, titleFirst: { default: false }, open: { default: true } },
    },
    taskList: { group: "block", content: "taskItem+", attrs: { id } },
    taskItem: {
      content: "paragraph block*",
      attrs: { checked: { default: false } },
    },
    bulletList: list,
    orderedList: { ...list, attrs: { id, start: { default: 1 } } },
    listItem: { content: "paragraph block*" },
    inlineMath: { inline: true, group: "inline", atom: true, attrs: { latex: { default: "" } } },
    blockMath: {
      group: "block",
      atom: true,
      attrs: { id, latex: { default: "" } },
    },
    mention: { inline: true, group: "inline", atom: true },
    hardBreak: { inline: true, group: "inline" },
    column: { group: "block", content: "block+" },
  },
  marks: { bold: {} },
});
const p = (value: string) =>
  schema.node(
    "paragraph",
    { id: value },
    schema.text(value, [schema.mark("bold")]),
  );
const initial = (at = 3) => {
  const doc = schema.node("doc", null, [p("First"), p("Last")]);
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, at),
    plugins: [history()],
  });
};

describe("number-row block shortcuts", () => {
  it("uses physical keys even when Option or Shift produces a symbol", () => {
    expect(
      blockTypeDigit({ key: "™", code: "Digit2", altKey: true, metaKey: true }),
    ).toBe(2);
    expect(
      blockTypeDigit({
        key: "$",
        code: "Digit4",
        shiftKey: true,
        ctrlKey: true,
      }),
    ).toBe(4);
    expect(blockTypeDigit({ key: "0", altKey: true, metaKey: true })).toBe(0);
    for (const flags of [
      { isComposing: true },
      { keyCode: 229 },
      { defaultPrevented: true },
      { shiftKey: true },
      { code: "Numpad1" },
    ]) {
      expect(
        blockTypeDigit({ key: "1", altKey: true, metaKey: true, ...flags }),
      ).toBeNull();
    }
    expect(blockTypeDigit({ key: "9", metaKey: true })).toBeNull();
  });
  it("keeps the slash menu and help panel aligned, including search aliases", () => {
    for (const mac of [false, true]) {
      blockTypeBindings(mac).forEach((binding, n) => {
        expect(blockShortcut(binding.label, mac)).toBe(
          (mac ? "⌘ ⌥ " : "Ctrl ⇧ ") + n,
        );
        expect(
          shortcutReference(binding.combo, mac, true).map((row) => row.id),
        ).toContain(binding.id);
        expect(
          shortcutReference("", mac, false).map((row) => row.id),
        ).not.toContain(binding.id);
      });
    }
    expect(shortcutReference("折叠列表", true, true)[0].keys).toEqual([
      "⌘",
      "⌥",
      "7",
    ]);
  });
  it("uses a single undo step and preserves the current offset and identity for all nine styles", () => {
    [
      "paragraph",
      "heading",
      "heading",
      "heading",
      "taskList",
      "bulletList",
      "orderedList",
      "toggle",
      "codeBlock",
    ].forEach((kind, digit) => {
      const state = initial(),
        tr = state.tr;
      expect(turnBlock(tr, digit)).toBe(true);
      tr.doc.check();
      const first = tr.doc.child(0);
      expect(first.type.name).toBe(kind);
      expect(first.attrs.id).toBe("First");
      expect(first.textContent).toBe("First");
      expect(tr.selection.$from.parentOffset).toBe(2);
      if (digit !== 8)
        expect(tr.selection.$from.parent.firstChild?.marks[0]?.type.name).toBe(
          "bold",
        );
      expect(tr.doc.child(1).eq(state.doc.child(1))).toBe(true);
      if (digit === 0) return;
      const after = state.apply(tr);
      let current = after;
      expect(undo(current, (t) => (current = current.apply(t)))).toBe(true);
      expect(current.doc.eq(state.doc)).toBe(true);
      const plain = after.tr;
      expect(turnBlock(plain, 0)).toBe(true);
      expect(plain.doc.child(0).type.name).toBe("paragraph");
      expect(plain.doc.child(0).attrs.id).toBe("First");
    });
  });
  it("splits an ordered list without renumbering or reformatting the siblings", () => {
    const rows = ["First", "Middle", "Last"].map((v) =>
      schema.node("listItem", null, p(v)),
    );
    const doc = schema.node(
      "doc",
      null,
      schema.node("orderedList", { id: "set", start: 5 }, rows),
    );
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, rows[0].nodeSize + 4),
    });
    for (const digit of [0, 1, 4, 5, 7, 8]) {
      const tr = state.tr;
      expect(turnBlock(tr, digit)).toBe(true);
      tr.doc.check();
      expect(tr.doc.childCount).toBe(3);
      expect(tr.doc.child(0).attrs).toMatchObject({ start: 5, id: "set" });
      expect(tr.doc.child(2).attrs).toMatchObject({ start: 7, id: null });
      expect(tr.doc.child(1).textContent).toBe("Middle");
      expect(tr.selection.$from.parent.textContent).toBe("Middle");
      expect(tr.selection.$from.parentOffset).toBe(1);
    }
  });
  it("converts reversed selections to a single list and back without losing the selection or marks", () => {
    const base = initial();
    const before = base.apply(
      base.tr.setSelection(TextSelection.create(base.doc, 11, 3)),
    );
    const tr = before.tr;
    expect(turnBlock(tr, 6)).toBe(true);
    tr.doc.check();
    expect(tr.doc.childCount).toBe(1);
    expect(tr.doc.firstChild?.childCount).toBe(2);
    expect(tr.selection.$anchor.parent.textContent).toBe("Last");
    expect(tr.selection.$anchor.parentOffset).toBe(3);
    expect(tr.selection.$head.parentOffset).toBe(2);
    const next = before.apply(tr);
    const headings = next.tr;
    expect(turnBlock(headings, 3)).toBe(true);
    headings.doc.check();
    expect(headings.doc.childCount).toBe(2);
    headings.doc.forEach((node) => {
      expect(node.type.name).toBe("heading");
      expect(node.attrs.level).toBe(3);
      expect(node.firstChild?.marks[0].type.name).toBe("bold");
    });
    expect(headings.selection.anchor).toBe(11);
    expect(headings.selection.head).toBe(3);
    let restored = next.apply(headings);
    expect(undo(restored, (t) => (restored = restored.apply(t)))).toBe(true);
    expect(restored.doc.eq(next.doc)).toBe(true);
  });
  it("changes two middle list rows together, including subitems", () => {
    const rows = ["One", "Two", "Three", "Four"].map((n, i) =>
      schema.node("listItem", null, i === 1 ? [p(n), p("Child")] : p(n)),
    );
    const list = schema.node("orderedList", { start: 5, id: "List" }, rows);
    const doc = schema.node("doc", null, list);
    const first = rows[0].nodeSize + 4;
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, first, first + rows[1].nodeSize),
    });
    for (const digit of [0, 2, 4, 5, 7]) {
      const tr = state.tr;
      expect(turnBlock(tr, digit)).toBe(true);
      tr.doc.check();
      expect(tr.doc.firstChild?.attrs.start).toBe(5);
      expect(tr.doc.lastChild?.attrs.start).toBe(8);
      expect(tr.doc.textContent).toBe("OneTwoChildThreeFour");
      expect(tr.selection.$from.parent.textContent).toBe("Two");
      expect(tr.selection.$to.parent.textContent).toBe("Three");
    }
  });
  it("supports the detached block selection used by the handle menu", () => {
    const state = initial(),
      tr = state.tr;
    const range = selectedBlocks(state, { anchorId: "Last", headId: "First" })!;
    expect(turnBlock(tr, 4, range)).toBe(true);
    expect(tr.doc.firstChild?.type.name).toBe("taskList");
    expect(tr.doc.firstChild?.childCount).toBe(2);
    expect(tr.selection.$from.parentOffset).toBe(0);
    expect(tr.selection.$to.parentOffset).toBe(4);
    tr.doc.check();
    expect(turnBlock(tr, 1, range)).toBe(false);
  });
  it("rejects the full change when the last line contains a rich atom incompatible with code", () => {
    const rich = schema.node("paragraph", null, [
      schema.text("End"),
      schema.node("mention"),
    ]);
    const doc = schema.node("doc", null, [p("Start"), rich]);
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 2, 10),
    });
    const tr = state.tr;
    expect(turnBlock(tr, 8)).toBe(false);
    expect(tr.docChanged).toBe(false);
  });
  it("does not lift a paragraph out of a column or erase a mention in code", () => {
    const title = schema.node("paragraph", null, [
      schema.text("Alpha"),
      schema.node("mention"),
    ]);
    const doc = schema.node("doc", null, [schema.node("column", null, title)]);
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 3),
    });
    const tr = state.tr;
    expect(turnBlock(tr, 2)).toBe(true);
    expect(tr.doc.firstChild?.firstChild?.type.name).toBe("heading");
    expect(turnBlock(state.tr, 8)).toBe(false);
  });
});

describe("converting a line into a subpage", () => {
  it("turns the whole text line into a link and keeps the original immutable", () => {
    const body = readBody(initial().doc.toJSON())!;
    const line = replaceLineWithPage(body, [0], "new");
    expect(line?.title).toBe("First");
    expect(line?.body.content[0]).toMatchObject({
      type: "paragraph",
      attrs: { id: "First" },
      content: [
        { type: "mention", attrs: { type: "page", id: "new", label: "First" } },
      ],
    });
    expect(line?.body.content[1]).toEqual(body.content[1]);
    expect(body.content[0].content?.[0].text).toEqual("First");
    expect(replaceLineWithPage(body, [1, 0], "new")).toBeNull();
    expect(replaceLineWithPage(body, [], "new")).toBeNull();
  });
  it("rejects ambiguous titles without truncating", () => {
    expect(
      lineTitle({ type: "paragraph", content: [{ type: "mention" }] }),
    ).toBeNull();
    expect(lineTitle(p("x".repeat(501)).toJSON())).toBeNull();
    expect(lineTitle(p("line 1\nline 2").toJSON())).toBeNull();
    expect(lineTitle({ type: "paragraph" })).toBe("");
  });
});

describe("closing an equation away from the previous caret", () => {
  const first = p("Old cursor");
  const pos = first.nodeSize;

  it("leaves unchanged inline source and history alone and resumes after the formula", () => {
    const math = schema.node("inlineMath", { latex: " x " });
    const doc = schema.node("doc", null, [first, schema.node("paragraph", null, [math])]);
    const state = EditorState.create({ doc });
    const draft = beginEquationDraft({ kind: "inline", pos: pos + 1, latex: " x " });
    const tr = finishEquationEdit(state, draft, "x")!;
    expect(tr.docChanged).toBe(false);
    expect(tr.selection.from).toBe(pos + 2);
    expect(tr.scrolledIntoView).toBe(false);
  });

  it("updates only the intended block and does not request a scroll", () => {
    const math = schema.node("blockMath", { id: "eq", latex: "x" });
    const doc = schema.node("doc", null, [first, math, p("Next")]);
    const state = EditorState.create({ doc });
    const draft = beginEquationDraft({ kind: "block", pos, latex: "x" });
    const changed = { ...draft, latex: "x+1" };
    const tr = finishEquationEdit(state, changed, changed.latex)!;
    expect(tr.doc.nodeAt(pos)?.attrs).toMatchObject({ id: "eq", latex: "x+1" });
    expect(tr.selection.from).toBe(pos + 2);
    expect(tr.scrolledIntoView).toBe(false);
    expect(finishEquationEdit(state, { ...changed, pos: 0 }, changed.latex)).toBeNull();
  });
});

describe("turn a complete line into display math", () => {
  it("converts the containing line with its id and restores formatting in one undo", () => {
    const before = initial();
    const state = before.apply(
      before.tr.setSelection(TextSelection.create(before.doc, 2, 4)),
    );
    const target = equationBlock(state)!;
    expect(target.latex).toBe("First");
    const transaction = replaceEquationBlock(state, target, "x^2")!;
    const changed = state.apply(transaction);
    expect(changed.doc.childCount).toBe(2);
    expect(changed.doc.firstChild?.type.name).toBe("blockMath");
    expect(changed.doc.firstChild?.attrs).toMatchObject({
      id: "First",
      latex: "x^2",
    });
    expect(changed.doc.lastChild?.eq(state.doc.lastChild!)).toBe(true);
    let restored = changed;
    expect(
      undo(changed, (tr) => {
        restored = changed.apply(tr);
      }),
    ).toBe(true);
    expect(restored.doc.eq(before.doc)).toBe(true);
  });

  it("rejects multiple text blocks, partial replacements and inline atoms", () => {
    const state = initial();
    const range = equationBlock(state)!;
    expect(
      replaceEquationBlock(state, { ...range, to: range.to - 1 }, "x"),
    ).toBeNull();
    expect(replaceEquationBlock(state, range, "  ")).toBeNull();
    expect(
      equationBlock(
        state.apply(
          state.tr.setSelection(TextSelection.create(state.doc, 2, 9)),
        ),
      ),
    ).toBeNull();
    expect(
      equationBlock(
        EditorState.create({
          doc: schema.node("doc", null, [
            schema.node("paragraph", null, [
              schema.text("x"),
              schema.node("mention"),
            ]),
          ]),
        }),
      ),
    ).toBeNull();
  });

  it("does not replace the required leading paragraph of a list item", () => {
    const doc = schema.node("doc", null, [
      schema.node("bulletList", null, [
        schema.node("listItem", null, [p("x")]),
      ]),
    ]);
    expect(equationBlock(EditorState.create({ doc }), 2)).toBeNull();
  });
});
