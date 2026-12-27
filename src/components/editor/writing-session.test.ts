import { describe, expect, it } from "vitest";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { Editor } from "@tiptap/react";
import { acceptWriting, shouldOpenWriter, writingInsertion, writingSession } from "./writing-session";

const schema = getSchema([StarterKit]);
function stateFor(text: string, from: number, to = from, type = "paragraph") {
  const block = schema.node(type, null, text ? [schema.text(text)] : []);
  const doc = schema.node("doc", null, [block]);
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, to) });
}
const space = { key: " ", altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, isComposing: false };

describe("temporary AI writing session", () => {
  it("only takes a bare Space in an empty top-level paragraph", () => {
    const blank = stateFor("", 1);
    expect(shouldOpenWriter(space, blank)).toBe(true);
    for (const flag of ["shiftKey", "isComposing", "ctrlKey", "metaKey", "altKey"]) {
      expect(shouldOpenWriter({ ...space, [flag]: true }, blank)).toBe(false);
    }
    expect(shouldOpenWriter(space, stateFor("not empty", 1))).toBe(false);
    expect(shouldOpenWriter(space, stateFor("selected", 1, 9))).toBe(false);
    expect(shouldOpenWriter(space, stateFor("", 1, 1, "codeBlock"))).toBe(false);
    expect(shouldOpenWriter(space, stateFor("", 1, 1, "heading"))).toBe(false);
  });
  it("only exposes selected words to a rewrite and keeps the surrounding sentence intact", () => {
    const session = writingSession(stateFor("Hello there.", 7, 12));
    expect(session.context).toBe("there");
    expect(writingInsertion(session, "**again**", true)).toMatchObject({
      range: { from: 7, to: 12 },
      content: [{ type: "text", text: "again", marks: [{ type: "bold" }] }],
    });
    expect(writingInsertion(session, "Next paragraph", false)).toMatchObject({
      range: { from: 14, to: 14 }, content: [{ type: "paragraph" }],
    });
  });
  it("fills an empty paragraph with real blocks, without a phantom line", () => {
    const session = writingSession(stateFor("", 1));
    expect(writingInsertion(session, "# Heading\n\n- One\n- Two", false)).toMatchObject({
      range: { from: 0, to: 2 }, content: [{ type: "heading" }, { type: "bulletList" }],
    });
    expect(writingInsertion(session, "wrong", true)).toBeNull();
    expect(writingInsertion(session, "   ", false)).toBeNull();
  });
  it("does not write through a changed or read-only editor", () => {
    const state = stateFor("hello", 1, 6);
    const session = writingSession(state);
    const other = { isEditable: true, state: stateFor("world", 1, 6) } as Editor;
    expect(acceptWriting(other, session, "oops", true)).toBe(false);
    expect(acceptWriting({ state, isEditable: false } as Editor, session, "oops", true)).toBe(false);
  });
});
