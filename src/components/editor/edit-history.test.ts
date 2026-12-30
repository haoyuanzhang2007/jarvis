import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import { taskItem } from "./extensions/task-item";
import { Toggle } from "./extensions/custom-blocks";
import { history, redo, undo, undoDepth } from "@tiptap/pm/history";
import { EditorState, Plugin, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { BlockIds, blockIdsTransaction } from "./extensions/block-ids";
import { Bookmark } from "./extensions/bookmark";
import { groupInput, separateEdit, separateInsertion } from "./edit-history";
import { turnBlock } from "./turn-block";
import { choosePaste, pasteLink } from "./paste-link";

const schema = getSchema([StarterKit, BlockIds, Bookmark, TaskList, taskItem("zh"), Toggle]);
function editor() {
  let id = 0;
  let before = false;
  let time = 100;
  let state = EditorState.create({
    doc: schema.node("doc", null, [schema.node("paragraph", { id: "a" })]),
    plugins: [history(), new Plugin({
      appendTransaction: (transactions, _, next) => blockIdsTransaction(transactions, next, () => "row" + ++id),
    })],
  });
  const send = (tr: Transaction) => {
    before = groupInput(tr, before);
    state = state.apply(tr.setTime(++time));
    return state;
  };
  return {
    get state() { return state; },
    send,
    type(text: string) { for (const c of text) send(state.tr.insertText(c)); },
    undo() { expect(undo(state, send)).toBe(true); return state.doc; },
    redo() { expect(redo(state, send)).toBe(true); return state.doc; },
  };
}

describe("adjacent edits with no typing delay", () => {
  it.each([["@明天", "12月31日 "], [":smi", "🙂"]])("restores the typed query %s separately", (text, result) => {
    const e = editor();
    e.type(text);
    const tr = e.state.tr;
    expect(separateInsertion({ tr })).toBe(true);
    e.send(tr.insertText(result, 1, 1 + text.length));
    e.type("接着写");
    expect(e.undo().textContent).toBe(result);
    expect(e.undo().textContent).toBe(text);
    expect(e.redo().textContent).toBe(result);
    expect(e.redo().textContent).toBe(result + "接着写");
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])("matches undo and redo after conversion with Mod+Alt+%i", digit => {
    const e = editor();
    e.type("12");
    const original = e.state.doc;
    const tr = e.state.tr;
    expect(turnBlock(tr, digit)).toBe(true);
    const converted = e.send(tr).doc;
    e.type("34");
    const typed = e.state.doc;
    expect(typed.textContent).toBe("1234");
    if (digit !== 8) expect(e.undo().eq(converted)).toBe(true);
    expect(e.undo().eq(original)).toBe(true);
    if (digit !== 8) expect(e.redo().eq(converted)).toBe(true);
    expect(e.redo().eq(typed)).toBe(true);
  });

  it("separates pointer ticks from task conversion, one another and subsequent typing", () => {
    const e = editor();
    e.type("复查");
    const text = e.state.doc;
    const convert = e.state.tr;
    expect(turnBlock(convert, 4)).toBe(true);
    const unchecked = e.send(convert).doc;
    const click = (checked: boolean) => e.send(e.state.tr.setNodeMarkup(1, undefined, { checked })).doc;
    const checked = click(true);
    click(false);
    click(true);
    e.send(e.state.tr.insertText("清单", 5));
    expect(undoDepth(e.state)).toBe(6);
    for (const expected of [checked, unchecked, checked, unchecked, text]) {
      expect(e.undo().eq(expected)).toBe(true);
    }
    for (const expected of [unchecked, checked, unchecked, checked]) {
      expect(e.redo().eq(expected)).toBe(true);
    }
    expect(e.redo().textContent).toBe("复查清单");
  });

  it.each(["paste", "cut", "drop", "custom", "convert"])("separates %s from typing on both sides", event => {
    const e = editor();
    e.type("before");
    const tr = e.state.tr.insertText("X");
    if (event === "custom") tr.setMeta("paste", true);
    else if (event === "convert") separateEdit(tr);
    else tr.setMeta("uiEvent", event);
    e.send(tr);
    e.send(e.state.tr.setMeta("focus", true));
    e.type("after");
    expect(undoDepth(e.state)).toBe(3);
    expect(e.undo().textContent).toBe("beforeX");
    expect(e.undo().textContent).toBe("before");
    expect(e.undo().textContent).toBe("");
    expect(e.redo().textContent).toBe("before");
    expect(e.redo().textContent).toBe("beforeX");
    expect(e.redo().textContent).toBe("beforeXafter");
  });

  it("undoes typing, conversion and URL in order even when IDs and an asynchronous title arrive", () => {
    const e = editor();
    const url = "https://example.org/article";
    const { tr, match } = pasteLink(e.state, url)!;
    const linked = e.send(tr).doc;
    const card = e.send(choosePaste(e.state, { ...match, doc: linked }, "bookmark")!).doc;
    expect(card.lastChild?.attrs.id).toBe("row1");
    const preview = e.send(e.state.tr.setNodeAttribute(0, "title", "Preview").setMeta("addToHistory", false)).doc;
    e.type("caption");
    const final = e.state.doc;
    expect(undoDepth(e.state)).toBe(3);
    expect(e.undo().eq(preview)).toBe(true);
    expect(e.undo().eq(linked)).toBe(true);
    expect(e.undo().textContent).toBe("");
    expect(e.redo().eq(linked)).toBe(true);
    expect(e.redo().eq(preview)).toBe(true);
    expect(e.redo().eq(final)).toBe(true);
  });
});
