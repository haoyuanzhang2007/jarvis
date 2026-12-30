import { expect, it } from "vitest";
import { history, redo, undo, undoDepth } from "@tiptap/pm/history";
import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { conflictEdit } from "./conflict-edit";

const schema = new Schema({ nodes: {
  doc: { content: "paragraph+" },
  paragraph: { attrs: { id: { default: null } }, content: "text*" },
  text: {},
} });
const doc = (...lines: string[]) => schema.node("doc", null, lines.map((text, i) =>
  schema.node("paragraph", { id: "p" + i }, schema.text(text))));
const base = doc("A", "B", "C");
const body = JSON.stringify(base.toJSON());

it("maps a caret and single-step undo through two remote edits on either side", () => {
  let state = EditorState.create({
    doc: base, selection: TextSelection.create(base, 5), plugins: [history()],
  });
  state = state.apply(state.tr.insertText("美团"));
  const latest = doc("变化较长", "B", "末尾");
  const tr = conflictEdit(state, body, JSON.stringify(state.doc.toJSON()), latest.toJSON())!;
  expect(tr.getMeta("preventUpdate")).toBe(true);
  state = state.apply(tr);
  expect(state.doc.eq(doc("变化较长", "B美团", "末尾"))).toBe(true);
  expect(state.selection.$head.parentOffset).toBe(3);
  expect(state.selection.$head.parent.textContent).toBe("B美团");
  expect(undoDepth(state)).toBe(1);
  undo(state, tr => { state = state.apply(tr); });
  expect(state.doc.eq(latest)).toBe(true);
  redo(state, tr => { state = state.apply(tr); });
  expect(state.doc.eq(doc("变化较长", "B美团", "末尾"))).toBe(true);
});

it("refuses a stale payload and never silently strips newer fields", () => {
  const local = doc("A", "改动", "C");
  const latest = doc("Z", "B", "C").toJSON();
  const payload = JSON.stringify(local.toJSON());
  expect(conflictEdit(EditorState.create({ doc: base }), body, payload, latest)).toBeNull();
  latest.content[0].content[0].attrs = { newer: "retain" };
  const state = EditorState.create({ doc: local });
  expect(conflictEdit(state, body, payload, latest)).toBeNull();
  expect(conflictEdit(state, body, payload, { type: "doc", content: null })).toBeNull();
  expect(conflictEdit(state, body, payload, undefined)).toBeNull();
});
