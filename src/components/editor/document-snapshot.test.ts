import { it, expect, describe, vi } from "vitest";
import { Schema, type Node } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { documentSnapshot, editingDocument } from "./document-snapshot";
import { readDraft, writeDraft } from "@/lib/draft-store";
import { brokenBlockReferences } from "./page-editor-blockrefs";

const schema = new Schema({
  nodes: {
    doc: { content: "block+", attrs: { id: { default: null } } },
    paragraph: {
      group: "block",
      content: "text*",
      attrs: { id: { default: null }, refBlockId: { default: null } },
    },
    toggle: { group: "block", content: "block*" },
    meetingNotes: {
      group: "block",
      atom: true,
      attrs: { transcript: { default: [] } },
    },
    text: {},
  },
  marks: { bold: {}, italic: {} },
});
const para = (n: number, text?: string) =>
  schema.node(
    "paragraph",
    { id: "b" + n },
    schema.text(text || "Line " + n, [schema.mark(n % 2 ? "italic" : "bold")]),
  );
const doc = (size: number) =>
  schema.node(
    "doc",
    {},
    Array.from({ length: size }, (_, i) => para(i)),
  );
const exact = (node: Node) => {
  const snapshot = documentSnapshot(node);
  const raw = JSON.stringify(node.toJSON());
  expect(snapshot.payload).toBe(raw);
  if (snapshot.quoted !== undefined)
    expect(snapshot.quoted).toBe(JSON.stringify(raw));
  let value = "";
  const storage = {
    setItem: (_: string, s: string) => (value = s),
    getItem: () => value,
    removeItem: () => (value = ""),
  };
  writeDraft(storage, "one", snapshot, 10);
  const encoded = value;
  expect(readDraft(storage, "one", 20)).toEqual({ savedAt: 10, payload: raw });
  writeDraft(storage, "one", raw, 10);
  expect(encoded).toBe(value);
};
describe("editor document snapshots", () => {
  it("keeps the exact save and draft strings including quotes, marks, UTF-16 and large nested content", () => {
    for (const n of [1, 63, 64, 850]) exact(doc(n));
    exact(
      schema.node("doc", {}, [
        ...doc(70).content.content,
        schema.node("toggle", {}, [
          para(70, '中文 “😀”\\\n"\r\nx\u0000x\uD800'),
        ]),
        schema.node("meetingNotes", {
          transcript: [{ text: "😀".repeat(5000), at: 21, speaker: '"A"' }],
        }),
      ]),
    );
    const other = new Schema({
      nodes: {
        doc: { content: "paragraph+", attrs: { title: { default: "other" } } },
        paragraph: {},
        text: {},
      },
    });
    exact(
      other.node(
        "doc",
        {},
        Array.from({ length: 66 }, () => other.node("paragraph")),
      ),
    );
  });
  it("uses the cached path with global document attributes and preserves changes to root data", () => {
    const node = doc(84);
    expect(node.attrs.id).toBe(null);
    expect(documentSnapshot(node).quoted).toBeDefined();
    exact(schema.node("doc", { id: '说明😀"doc\\' }, node.content));
    exact(node);
    const plain = new Schema({
      nodes: { doc: { content: "p+" }, p: {}, text: {} },
    });
    exact(
      plain.node(
        "doc",
        {},
        Array.from({ length: 68 }, () => plain.node("p")),
      ),
    );
  });
  it("reuses the immutable parts and serializes just the changed paragraph, even with the same block id", () => {
    const node = doc(90);
    const untouched = vi.spyOn(node.child(64), "toJSON");
    documentSnapshot(node);
    const edited = EditorState.create({ doc: node }).tr.insertText(
      "new ",
      1,
    ).doc;
    const next = documentSnapshot(edited);
    expect(untouched).toHaveBeenCalledTimes(1);
    untouched.mockRestore();
    expect(edited.firstChild?.attrs.id).toBe(node.firstChild?.attrs.id);
    expect(next.payload).toBe(JSON.stringify(edited.toJSON()));
    exact(
      schema.node("doc", {}, [
        ...edited.content.content.slice(3).reverse(),
        edited.firstChild!,
      ]),
    );
    exact(node);
  });
  it("does not hide nested broken links added after an initial clean pass", () => {
    const node = doc(85);
    expect(brokenBlockReferences(node)).toEqual([]);
    const link = schema.node("paragraph", { id: "ref", refBlockId: "b85" });
    const changed = schema.node("doc", {}, [
      ...node.content.content,
      schema.node("toggle", {}, [link]),
    ]);
    expect(brokenBlockReferences(changed)).toEqual(["b85"]);
    expect(
      brokenBlockReferences(
        schema.node("doc", {}, [...changed.content.content, para(85)]),
      ),
    ).toEqual([]);
    expect(brokenBlockReferences(changed)).toEqual(["b85"]);
  });
});

it("prepares the editor's trailing caret without mutating the saved baseline", () => {
  const atom = { type: "interactiveVisual", attrs: { id: "visual-1" } };
  const before = Object.freeze({ type: "doc", content: [atom] });
  const seed = editingDocument(before);
  expect(seed.content).toEqual([atom, { type: "paragraph" }]);
  expect(before.content).toHaveLength(1);
  expect(editingDocument(seed)).toBe(seed);
  expect(editingDocument(null).content).toEqual([{ type: "paragraph" }]);
});

it.each(["heading", "bulletList", "orderedList", "taskList", "blockquote", "toggle"])(
  "does not invent an empty paragraph after a writable %s on reopen", type => {
    const source = { type: "doc", content: [{ type }] };
    expect(editingDocument(source)).toBe(source);
    const spaced = { type: "doc", content: [{ type }, { type: "paragraph" }, { type: "paragraph" }] };
    expect(editingDocument(spaced)).toBe(spaced);
  },
);
