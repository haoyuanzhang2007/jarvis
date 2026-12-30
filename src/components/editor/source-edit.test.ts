import { getSchema, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { BlockIds } from "./extensions/block-ids";
import { BlockColors } from "./extensions/block-colors";
import { editPageSource, pageSource } from "./source-edit";

const schema = getSchema([
  StarterKit, BlockIds, BlockColors,
  Node.create({
    name: "xPost", group: "block", content: "block+",
    addAttributes: () => ({ url: { default: null }, author: { default: null } }),
  }),
]);
const paragraph = (id: string, text = "") =>
  schema.node("paragraph", { id }, text ? schema.text(text) : undefined);
const post = schema.node("xPost", { id: "x", author: "Jane", url: "https://x.com/jane/status/20" }, [
  paragraph("inside", "Private notes on the saved post"),
]);
function editor(...blocks: PMNode[]) {
  return EditorState.create({ doc: schema.node("doc", null, blocks), plugins: [history()] });
}
function apply(state: EditorState, text: string) {
  const result = editPageSource(state, pageSource(state.doc), text);
  if (result.action !== "apply") throw new Error(JSON.stringify(result));
  return state.apply(result.tr);
}

describe("Markdown page source", () => {
  it("does not create a transaction for an unchanged rich page", () => {
    const state = editor(post, paragraph("end"));
    const source = pageSource(state.doc);
    expect(editPageSource(state, source, source.text)).toEqual({ action: "close" });
  });

  it("restores the original card when both surrounding paragraphs change, undoing in one step", () => {
    const state = editor(paragraph("a", "Before"), post, paragraph("b", "After"));
    const draft = pageSource(state.doc).text.replace("Before", "First").replace("After", "Last");
    const next = apply(state, draft);
    expect(next.doc.childCount).toBe(3);
    expect(next.doc.child(1)).toBe(post);
    expect(next.doc.child(0).attrs.id).toBe("a");
    expect(next.doc.child(2).attrs.id).toBe("b");
    expect(next.doc.child(2).textContent).toBe("Last");
    expect(undo(next, tr => expect(next.apply(tr).doc.eq(state.doc)).toBe(true))).toBe(true);
  });

  it("does not lose a card on a conflicting or unrepresentable edit", () => {
    const state = editor(paragraph("a", "Draft"), post);
    const source = pageSource(state.doc);
    const draft = source.text.replace("Private", "Edited");
    expect(editPageSource(state, source, draft)).toEqual({ action: "error", reason: "rich" });
    const live = state.apply(state.tr.insertText("new", 1));
    expect(editPageSource(live, source, draft)).toEqual({ action: "error", reason: "changed" });
    expect(live.doc.textContent.startsWith("newDraft")).toBe(true);
  });

  it("matches a complete saved post even if its attribution occurs earlier", () => {
    const state = editor(post);
    const text = pageSource(state.doc).text;
    const next = apply(state, text.split("\n")[0] + "\n\nSee below\n\n" + text);
    expect(next.doc.childCount).toBe(3);
    expect(next.doc.firstChild?.type.name).toBe("paragraph");
    expect(next.doc.lastChild).toBe(post);
  });

  it("can remove a plain paragraph identical to the first line of a protected card", () => {
    const attribution = pageSource(editor(post).doc).text.split("\n")[0];
    const state = editor(paragraph("label", attribution), post, paragraph("b", "End"));
    const next = apply(state, pageSource(editor(post).doc).text + "\n\nUpdated");
    expect(next.doc.childCount).toBe(2);
    expect(next.doc.firstChild).toBe(post);
    expect(next.doc.lastChild?.attrs.id).toBe("b");
  });

  it("preserves underline on a neighbouring edit and rejects a lossy replacement", () => {
    const styled = schema.node("paragraph", { id: "important" }, schema.text("Important", [schema.mark("underline")]));
    const state = editor(styled, paragraph("b", "Next"));
    const source = pageSource(state.doc);
    expect(apply(state, source.text.replace("Next", "Changed")).doc.firstChild).toBe(styled);
    expect(editPageSource(state, source, source.text.replace("Important", "Note"))).toEqual({
      action: "error", reason: "rich",
    });
  });

  it("reserves one match per styled paragraph even when all projections are identical", () => {
    const first = schema.node("paragraph", { blockColor: "blue" }, schema.text("Repeat"));
    const last = schema.node("paragraph", { blockColor: "red" }, schema.text("Repeat"));
    const state = editor(paragraph("plain", "Repeat"), first, last);
    const next = apply(state, "Repeat\n\nRepeat\n\nEnd");
    expect(next.doc.child(0)).toBe(first);
    expect(next.doc.child(1)).toBe(last);
    expect(editPageSource(state, pageSource(state.doc), "Repeat\n\nEnd")).toEqual({
      action: "error", reason: "rich",
    });
  });

  it("retains separate anchors on repeated paragraphs and does not reuse ids on insertion", () => {
    const state = editor(paragraph("first", "Same"), paragraph("second", "Same"));
    const next = apply(state, "Same\n\nExtra\n\nSame");
    expect(next.doc.child(0).attrs.id).toBe("first");
    expect(next.doc.child(1).attrs.id).toBeFalsy();
    expect(next.doc.child(2).attrs.id).toBe("second");
  });

  it("does not insert a phantom blank paragraph when filling an empty page", () => {
    const next = apply(editor(paragraph("start")), "#### Heading");
    expect(next.doc.childCount).toBe(1);
    expect(next.doc.firstChild?.attrs.level).toBe(4);
  });

  it("preserves blank lines and the original block behind a deep link", () => {
    const state = editor(paragraph("a", "Note"), paragraph("space"), paragraph("b", "Details"));
    const text = pageSource(state.doc).text.replace("Note", "New note");
    const next = apply(state, text);
    expect(next.doc.childCount).toBe(3);
    expect(next.doc.child(1)).toBe(state.doc.child(1));
    expect(next.doc.child(2)).toBe(state.doc.child(2));
    expect(next.doc.child(0).attrs.id).toBe("a");
  });

  it("inserts and removes complete paragraphs without touching a saved post", () => {
    const state = editor(paragraph("first", "Before"), post, paragraph("last", "After"));
    const draft = pageSource(state.doc).text.replace("Before\n\n", "").replace("After", "After\n\nNew");
    const next = apply(state, draft);
    expect(next.doc.childCount).toBe(3);
    expect(next.doc.child(0)).toBe(post);
    expect(next.doc.child(1)).toBe(state.doc.child(2));
    expect(next.doc.lastChild?.textContent).toBe("New");
  });

  it("refuses a node missing from the active schema instead of replacing the note with a fallback", () => {
    const state = editor(paragraph("a", "One"));
    expect(editPageSource(state, pageSource(state.doc), "$x$"))
      .toEqual({ action: "error", reason: "invalid" });
  });
});
